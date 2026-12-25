/**
 * Playwright E2E regression test for WCAG 2.2 SC 4.1.3 Status Messages
 * across ParentPortalView, StoryLibraryView, HouseholdLinkModal, and ParentLockModal.
 *
 * Serves `dist/` over an ephemeral local HTTP server (or uses TEST_URL if set)
 * and runs against headless Chrome with no live Firebase/network calls.
 */
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDistFile } from '../../scripts/distPath.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const distDir = path.join(repoRoot, 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

function startDistServer() {
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('dist/index.html not found. Run `npm run build` before running this E2E test.');
  }
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const target = resolveDistFile(distDir, req.url || '/');
      let filePath = target && fs.existsSync(target) && fs.statSync(target).isFile()
        ? target
        : path.join(distDir, 'index.html');
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function seedInitializedState(page) {
  await page.evaluate(() => {
    const storageKey = 'little_heroes_adventure_master_v10';
    const raw = localStorage.getItem(storageKey);
    const st = raw ? JSON.parse(raw) : {};
    st.household = {
      ...(st.household || {}),
      isInitialized: true,
      name: 'Test Hero Family',
      syncCode: 'HERO-4321',
      setupStep: 'done',
      onboardingStage: 'completed'
    };
    st.activeView = 'dashboard';
    st.settings = { ...(st.settings || {}), bedtimeCurfewEnabled: false };
    st.parentSettings = {
      ...(st.parentSettings || {}),
      parentPin: '1234',
      pinEnabled: true,
      biometricsEnabled: true
    };
    if (Array.isArray(st.heroes) && st.heroes.length > 0) {
      st.heroes = st.heroes.map((h) => ({ ...h, hasCompletedOnboarding: true }));
    } else {
      st.heroes = [{ id: 'hero_1', name: 'Leo', xp: 120, coins: 50, level: 2, hasCompletedOnboarding: true }];
    }
    st.selectedHeroId = st.heroes[0].id;
    st.selectedHero = { ...(st.selectedHero || st.heroes[0]), hasCompletedOnboarding: true };
    localStorage.setItem(storageKey, JSON.stringify(st));
  });
}

async function main() {
  const externalUrl = process.env.TEST_URL;
  const { server, url } = externalUrl ? { server: null, url: externalUrl } : await startDistServer();

  const browser = await chromium.launch({
    headless: true,
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
  });

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const page = await context.newPage();

    // Prevent external font/CDN requests from hanging offline test runs
    await page.route('**/*', (route) => {
      const reqUrl = route.request().url();
      if (reqUrl.startsWith(url) || reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
        if (reqUrl.includes('/api/storyweaver/books')) {
          return route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ ok: false, error: 'StoryWeaver unreachable in test' })
          });
        }
        return route.continue();
      }
      return route.abort();
    });

    console.log(`🌐 Opening ${url}...`);
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#app', { timeout: 15000 });
    await seedInitializedState(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('nav[aria-label="Primary navigation"]', { timeout: 15000 });
    await page.waitForTimeout(300);

    // Dismiss any incidental dialog
    for (let i = 0; i < 3; i++) {
      if (await page.locator('[role="dialog"][aria-modal="true"]').count() === 0) break;
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
    }

    // Verify persistent live regions exist on document.body outside #app
    const liveRegions = await page.evaluate(() => {
      const polite = document.getElementById('lh-live-region-polite');
      const assertive = document.getElementById('lh-live-region-assertive');
      return {
        politeMounted: Boolean(polite && polite.parentElement === document.body),
        politeRole: polite?.getAttribute('role'),
        politeLive: polite?.getAttribute('aria-live'),
        assertiveMounted: Boolean(assertive && assertive.parentElement === document.body),
        assertiveRole: assertive?.getAttribute('role'),
        assertiveLive: assertive?.getAttribute('aria-live')
      };
    });
    assert.equal(liveRegions.politeMounted, true);
    assert.equal(liveRegions.politeRole, 'status');
    assert.equal(liveRegions.politeLive, 'polite');
    assert.equal(liveRegions.assertiveMounted, true);
    assert.equal(liveRegions.assertiveRole, 'alert');
    assert.equal(liveRegions.assertiveLive, 'assertive');
    console.log('  ✅ Persistent body live regions verified');

    // =========================================================================
    // 1. ParentLockModal: passkey failure renders role="alert" aria-live="assertive"
    // =========================================================================
    console.log('Checking ParentLockModal passkey alert live region...');
    await page.evaluate(() => {
      window.PublicKeyCredential = class {};
      window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = async () => true;
      localStorage.setItem('lh_passkey_credential_id', 'mock-cred-id');
      if (navigator.credentials) {
        navigator.credentials.get = () => Promise.reject(new Error('Passkey scan cancelled in test'));
      }
    });
    await page.click('#header-lock-btn');
    await page.waitForSelector('#parent-modal-backdrop', { timeout: 10000 });
    await page.waitForTimeout(300);

    const biometricTab = page.locator('#parent-auth-tab-fingerprint');
    if (await biometricTab.isVisible().catch(() => false)) {
      await biometricTab.click();
      await page.waitForTimeout(150);
    }
    const triggerBtn = page.locator('#parent-biometric-trigger-btn');
    if (await triggerBtn.isVisible().catch(() => false)) {
      await triggerBtn.click();
      await page.waitForTimeout(400);
      const alertEl = page.locator('#parent-modal-backdrop p[role="alert"][aria-live="assertive"]').first();
      assert.equal(await alertEl.isVisible(), true, 'Expected passkey error alert with role="alert" and aria-live="assertive"');
      const alertText = (await alertEl.textContent() || '').trim();
      assert.ok(alertText.length > 0, 'Expected non-empty passkey error text');
      const assertiveShellText = await page.evaluate(() => document.getElementById('lh-live-region-assertive')?.textContent || '');
      assert.notEqual(assertiveShellText, alertText, 'ParentLockModal inline alert must not double-announce via shell live region');
      await page.screenshot({ path: '/tmp/live-regions-parent-lock.png', fullPage: false });
      console.log(`  ✅ ParentLockModal passkey error alert verified: "${alertText}"`);
    } else {
      console.log('  ℹ️ ParentLockModal fingerprint tab unavailable in this context');
    }

    // Unlock Parent Portal with PIN 1234
    const pinTab = page.locator('#parent-auth-tab-pin');
    if (await pinTab.isVisible().catch(() => false)) {
      await pinTab.click();
      await page.waitForTimeout(200);
    }
    const setupInput = page.locator('#parent-pin-setup-input');
    if (await setupInput.isVisible().catch(() => false)) {
      await setupInput.fill('5921');
      await page.fill('#parent-pin-confirm-input', '5921');
      await page.click('#parent-pin-setup-submit');
    } else {
      await page.waitForSelector('#parent-pin-input', { timeout: 5000 });
      await page.fill('#parent-pin-input', '1234');
      await page.click('#parent-pin-submit');
    }
    await page.waitForSelector('#admin-tab-bar', { timeout: 15000 });

    // =========================================================================
    // 2. ParentPortalView (Reports tab): #analytics-chat-thread, #chat-streaming-bubble,
    //    and terminal single announcement on submit
    // =========================================================================
    console.log('Checking ParentPortalView AI Data Assistant live regions...');
    await page.click('#admin-domain-insights');
    await page.waitForSelector('#admin-tab-reports', { timeout: 10000 });
    await page.click('#admin-tab-reports');
    await page.waitForSelector('#analytics-chat-thread', { timeout: 10000 });

    const chatThread = page.locator('#analytics-chat-thread');
    assert.equal(await chatThread.getAttribute('role'), 'log');
    assert.equal(await chatThread.getAttribute('aria-live'), 'polite');

    const streamingBubble = page.locator('#chat-streaming-bubble');
    assert.equal(await streamingBubble.getAttribute('aria-live'), 'off');

    // Track mutations on persistent live regions while submitting a chat prompt
    await page.evaluate(() => {
      window.__liveMutations = [];
      for (const id of ['lh-live-region-polite', 'lh-live-region-assertive']) {
        const el = document.getElementById(id);
        if (!el) continue;
        el.textContent = '';
        const obs = new MutationObserver(() => {
          const text = (el.textContent || '').trim();
          if (text) window.__liveMutations.push({ id, text });
        });
        obs.observe(el, { childList: true, characterData: true, subtree: true });
      }
    });

    await page.fill('#analytics-chat-input', 'How are streaks looking today?');
    await page.click('#analytics-chat-send-btn');

    // Wait for streaming to finish and terminal announcement to commit
    await page.waitForFunction(() => (window.__liveMutations || []).length > 0, { timeout: 10000 });
    await page.waitForTimeout(300);

    const chatMutations = await page.evaluate(() => window.__liveMutations || []);
    assert.equal(chatMutations.length, 1, `Expected exactly 1 terminal chat announcement, got ${chatMutations.length}: ${JSON.stringify(chatMutations)}`);
    await page.screenshot({ path: '/tmp/live-regions-parent-portal.png', fullPage: false });
    console.log(`  ✅ ParentPortalView chat log + single terminal announcement verified (${chatMutations[0].id})`);

    // =========================================================================
    // 3. HouseholdLinkModal: open modal and verify live region isolation
    // =========================================================================
    console.log('Checking HouseholdLinkModal...');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('open-household-modal')));
    await page.waitForSelector('#household-modal-backdrop, [data-modal-id="household-link-modal"]', { timeout: 10000 });
    await page.waitForTimeout(200);
    const liveNotInert = await page.evaluate(() => {
      const polite = document.getElementById('lh-live-region-polite');
      const assertive = document.getElementById('lh-live-region-assertive');
      return !polite?.hasAttribute('inert') && !assertive?.hasAttribute('inert');
    });
    assert.equal(liveNotInert, true, 'Persistent live regions must stay active while HouseholdLinkModal is open');
    await page.screenshot({ path: '/tmp/live-regions-household-modal.png', fullPage: false });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    console.log('  ✅ HouseholdLinkModal verified');

    // =========================================================================
    // 4. StoryLibraryView: offline notice (role="status") & load-more error (role="alert")
    // =========================================================================
    console.log('Checking StoryLibraryView offline status and fetch error alert...');
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#header-bedtime-btn', { timeout: 10000 });
    await page.click('#header-bedtime-btn');
    await page.waitForTimeout(300);
    const bookshelfTab = page.locator('#bedtime-tab-bookshelf, button:has-text("Bookshelf"), button:has-text("Saved")').first();
    if (await bookshelfTab.isVisible().catch(() => false)) {
      await bookshelfTab.click();
      await page.waitForTimeout(250);
    }
    await page.waitForSelector('#bookshelf-open-picture-books-btn', { timeout: 10000 });
    await page.click('#bookshelf-open-picture-books-btn');
    await page.waitForSelector('#story-library-back-btn', { timeout: 10000 });

    // Trigger failed "More books" fetch (route returns 503) -> libraryState.error with role="alert"
    const moreBtn = page.locator('#story-library-more-btn');
    assert.equal(await moreBtn.isVisible(), true, 'Expected #story-library-more-btn');
    await page.evaluate(() => {
      const assertive = document.getElementById('lh-live-region-assertive');
      if (assertive) assertive.textContent = '';
    });
    await moreBtn.click();
    const errorAlert = page.locator('p[role="alert"][aria-live="assertive"]').filter({ hasText: 'StoryWeaver' });
    await errorAlert.waitFor({ state: 'visible', timeout: 10000 });
    const assertiveDuringStoryErr = await page.evaluate(() => document.getElementById('lh-live-region-assertive')?.textContent || '');
    assert.equal(assertiveDuringStoryErr, '', 'StoryLibraryView inline alert must not double-announce via shell live region');

    // Trigger offline state -> offline notice with role="status" aria-live="polite"
    await context.setOffline(true);
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
      window.dispatchEvent(new Event('offline'));
    });
    await page.waitForTimeout(300);
    // Trigger a light re-render (e.g., clicking a level filter chip) so renderStoryLibraryView picks up navigator.onLine === false
    const allBooksChip = page.locator('button:has-text("All books")').first();
    if (await allBooksChip.isVisible().catch(() => false)) {
      await allBooksChip.click();
      await page.waitForTimeout(250);
    }
    const offlineStatus = page.locator('p[role="status"][aria-live="polite"]').filter({ hasText: "You're offline" });
    await offlineStatus.waitFor({ state: 'visible', timeout: 5000 });
    await page.screenshot({ path: '/tmp/live-regions-story-library.png', fullPage: false });
    console.log('  ✅ StoryLibraryView offline status and error alert verified');

    console.log('\n🎉 ALL PLAYWRIGHT LIVE-REGION E2E CHECKS PASSED!\n');
  } finally {
    await browser.close();
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  }
}

main().catch((err) => {
  console.error('❌ Playwright live-region E2E verification failed:', err);
  process.exit(1);
});
