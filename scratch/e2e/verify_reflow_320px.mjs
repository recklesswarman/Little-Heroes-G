/**
 * scratch/verify_reflow_320px.mjs
 *
 * Automated WCAG 2.2 SC 1.4.10 Reflow (320px / 400% zoom) & 390px regression guardrail.
 * Verifies:
 *  - Document horizontal overflow equals 0px (scrollWidth <= innerWidth) across
 *    Dashboard, Profile, Dino Workout, Dance Party, and all 12 Parent Portal tabs.
 *  - Primary controls stay inside [0, innerWidth] with >= 44x44px touch targets.
 *  - #live-rex-floating-btn is visible, keyboard focusable, and >= 44x44px inside
 *    the in-flow #narrow-companion-strip below <header> on standard kid views below 428px,
 *    without overlapping header coins or view content, and hidden on Parent Portal.
 *
 * Usage:
 *   node scratch/verify_reflow_320px.mjs
 *   TEST_URL=http://127.0.0.1:4173 node scratch/verify_reflow_320px.mjs
 *   SAVE_SCREENSHOTS=1 node scratch/verify_reflow_320px.mjs
 */
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const VIEWPORTS = [
  { name: '320x640', width: 320, height: 640 },
  { name: '390x844', width: 390, height: 844 }
];

const SAVE_SCREENSHOTS = process.env.SAVE_SCREENSHOTS === '1';
const CHROME_PATH = process.env.CHROME_PATH || '/usr/bin/google-chrome';

const ADMIN_DOMAINS = [
  { domainId: 'inbox', subTabs: [] },
  { domainId: 'family', subTabs: ['kids', 'tasks', 'meals', 'spelling'] },
  { domainId: 'rewards', subTabs: [] },
  { domainId: 'safety', subTabs: ['screentime', 'rex', 'story', 'security'] },
  { domainId: 'insights', subTabs: ['analytics', 'reports'] }
];

const GUEST_PREVIEW_ROUTES = [
  { view: 'adventures_map', label: 'Adventures' },
  { view: 'dance_party', label: 'Arcade' },
  { view: 'battle', label: 'Toothbrush Battle' }
];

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

async function waitForServer(url, timeoutMs = 20000) {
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
  throw new Error(`Timed out waiting for preview server at ${url}`);
}

async function startPreviewServerIfNeeded() {
  if (process.env.TEST_URL) {
    return { url: process.env.TEST_URL, stop: () => {} };
  }
  const distIndex = path.resolve('dist/index.html');
  if (!fs.existsSync(distIndex)) {
    throw new Error('dist/index.html not found. Run `npm run build` before running verify_reflow_320px.mjs (or pass TEST_URL).');
  }
  const port = await getFreePort();
  const url = `http://127.0.0.1:${port}`;
  const viteBin = path.resolve('node_modules/vite/bin/vite.js');
  const child = spawn(
    process.execPath,
    [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--bypass-lock'],
    { stdio: 'ignore', env: { ...process.env } }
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

async function seedAppState(page, baseUrl) {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#app', { timeout: 15000 });
  await page.evaluate(() => {
    const storageKey = 'little_heroes_adventure_master_v10';
    const raw = localStorage.getItem(storageKey);
    const st = raw ? JSON.parse(raw) : {};
    st.household = {
      ...(st.household || {}),
      isInitialized: true,
      name: 'The Super Adventurer Family Household',
      syncCode: 'HERO-REFLOW99',
      setupStep: 'done',
      onboardingStage: 'completed'
    };
    st.hasCompletedOnboarding = true;
    st.parentSettings = {
      ...(st.parentSettings || {}),
      pinConfigured: true,
      pinLockEnabled: true,
      parentPin: '1234'
    };
    st.activeView = 'dashboard';
    if (!Array.isArray(st.heroes) || st.heroes.length === 0) {
      st.heroes = [
        {
          id: 'hero_1',
          name: 'Leo',
          title: 'Little Hero Adventurer',
          coins: 250,
          points: 40,
          gameDifficulty: 'medium',
          hasCompletedOnboarding: true,
          interests: ['Dinosaurs', 'Space']
        }
      ];
      st.selectedHero = { ...st.heroes[0] };
    } else {
      for (const h of st.heroes) {
        h.hasCompletedOnboarding = true;
      }
      st.heroes[0].interests = ['Dinosaurs', 'Space'];
      if (st.selectedHero) {
        st.selectedHero.hasCompletedOnboarding = true;
        st.selectedHero.interests = ['Dinosaurs', 'Space'];
      }
    }
    localStorage.setItem(storageKey, JSON.stringify(st));
  });
}

async function assertNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    innerWidth: window.innerWidth,
    bodyScrollWidth: document.body ? document.body.scrollWidth : 0
  }));
  assert.ok(
    metrics.scrollWidth <= metrics.clientWidth && metrics.scrollWidth <= metrics.innerWidth,
    `[${label}] Horizontal overflow detected: documentElement.scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth} / innerWidth=${metrics.innerWidth} (body=${metrics.bodyScrollWidth})`
  );
}

async function assertBoxInViewport(page, selector, label, { minWidth = 44, minHeight = 44, checkAll = false } = {}) {
  const locator = page.locator(selector);
  const count = await locator.count();
  assert.ok(count >= 1, `[${label}] Expected selector "${selector}" to exist, found 0`);
  const indices = checkAll ? Array.from({ length: count }, (_, i) => i) : [0];
  const vw = page.viewportSize().width;

  for (const idx of indices) {
    const el = locator.nth(idx);
    await el.scrollIntoViewIfNeeded();
    const visible = await el.isVisible();
    assert.ok(visible, `[${label}] "${selector}"[${idx}] must be visible`);
    const box = await el.boundingBox();
    assert.ok(box, `[${label}] "${selector}"[${idx}] must have a bounding box`);
    assert.ok(
      box.x >= -0.5,
      `[${label}] "${selector}"[${idx}] clipped off left edge: left=${box.x.toFixed(1)}`
    );
    assert.ok(
      box.x + box.width <= vw + 0.5,
      `[${label}] "${selector}"[${idx}] overflows right edge: right=${(box.x + box.width).toFixed(1)} > ${vw}`
    );
    if (minWidth > 0) {
      assert.ok(
        box.width >= minWidth - 0.5,
        `[${label}] "${selector}"[${idx}] width ${box.width.toFixed(1)}px < ${minWidth}px`
      );
    }
    if (minHeight > 0) {
      assert.ok(
        box.height >= minHeight - 0.5,
        `[${label}] "${selector}"[${idx}] height ${box.height.toFixed(1)}px < ${minHeight}px`
      );
    }
  }
}

async function assertNarrowCompanionVisibleAndInFlow(page, label) {
  const vw = page.viewportSize().width;
  const strip = page.locator('#narrow-companion-strip');
  assert.equal(await strip.count(), 1, `[${label}] Expected exactly one #narrow-companion-strip below 428px`);
  assert.ok(await strip.isVisible(), `[${label}] #narrow-companion-strip must be visible at ${vw}px`);

  const rexBtn = page.locator('#live-rex-floating-btn');
  assert.equal(await rexBtn.count(), 1, `[${label}] Expected exactly one #live-rex-floating-btn in DOM`);
  await assertBoxInViewport(page, '#live-rex-floating-btn', `${label} Live Rex`, { minWidth: 44, minHeight: 44 });

  // Verify keyboard focusability
  await rexBtn.focus();
  const focusedId = await page.evaluate(() => document.activeElement?.id);
  assert.equal(focusedId, 'live-rex-floating-btn', `[${label}] #live-rex-floating-btn must be keyboard focusable`);

  // Verify non-fixed in-flow placement below <header> and above <main> without overlapping header coins
  const layout = await page.evaluate(() => {
    const header = document.querySelector('header');
    const stripEl = document.getElementById('narrow-companion-strip');
    const main = document.getElementById('main-content');
    const btn = document.getElementById('live-rex-floating-btn');
    const coins = document.getElementById('header-currency-pill');
    const stripStyle = stripEl ? getComputedStyle(stripEl) : null;
    const btnStyle = btn ? getComputedStyle(btn) : null;
    return {
      stripPosition: stripStyle?.position,
      btnPosition: btnStyle?.position,
      headerBottom: header?.getBoundingClientRect().bottom ?? 0,
      stripTop: stripEl?.getBoundingClientRect().top ?? 0,
      stripBottom: stripEl?.getBoundingClientRect().bottom ?? 0,
      mainTop: main?.getBoundingClientRect().top ?? 0,
      coinsRect: coins?.getBoundingClientRect() ? {
        left: coins.getBoundingClientRect().left,
        right: coins.getBoundingClientRect().right,
        top: coins.getBoundingClientRect().top,
        bottom: coins.getBoundingClientRect().bottom
      } : null,
      btnRect: btn?.getBoundingClientRect() ? {
        left: btn.getBoundingClientRect().left,
        right: btn.getBoundingClientRect().right,
        top: btn.getBoundingClientRect().top,
        bottom: btn.getBoundingClientRect().bottom
      } : null
    };
  });

  assert.notEqual(layout.stripPosition, 'fixed', `[${label}] #narrow-companion-strip must not be position: fixed`);
  assert.notEqual(layout.btnPosition, 'fixed', `[${label}] #live-rex-floating-btn must not be position: fixed`);
  assert.ok(
    layout.stripTop >= layout.headerBottom - 1,
    `[${label}] #narrow-companion-strip (top=${layout.stripTop}) must sit below <header> (bottom=${layout.headerBottom})`
  );
  assert.ok(
    layout.mainTop >= layout.stripBottom - 1,
    `[${label}] <main> (top=${layout.mainTop}) must sit below #narrow-companion-strip (bottom=${layout.stripBottom})`
  );
  if (layout.coinsRect && layout.btnRect) {
    const overlapsCoins = !(
      layout.btnRect.right <= layout.coinsRect.left ||
      layout.btnRect.left >= layout.coinsRect.right ||
      layout.btnRect.bottom <= layout.coinsRect.top ||
      layout.btnRect.top >= layout.coinsRect.bottom
    );
    assert.equal(overlapsCoins, false, `[${label}] #live-rex-floating-btn must not overlap header coins`);
  }
}

async function runViewportSuite(browser, baseUrl, vp) {
  console.log(`\n📱 Testing viewport ${vp.name} (${vp.width}x${vp.height})...`);
  const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
  const page = await context.newPage();

  // Bypass UTC curfew with deterministic daytime clock
  await page.clock.install({ time: new Date('2026-06-15T15:00:00Z') });

  await seedAppState(page, baseUrl);

  // 1. Dashboard
  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('nav[aria-label="Primary navigation"]', { timeout: 15000 });
  await page.waitForTimeout(350);
  await assertNoHorizontalOverflow(page, `${vp.name} Dashboard`);
  await assertNarrowCompanionVisibleAndInFlow(page, `${vp.name} Dashboard`);
  if (SAVE_SCREENSHOTS) {
    await page.screenshot({ path: `/tmp/reflow-${vp.width}-dashboard.png`, fullPage: false });
  }
  console.log(`  ✅ Dashboard (${vp.name}): 0px overflow, Live Rex strip visible & focusable`);

  // 2. Profile (Kid-Only Hero Passport)
  await page.goto(`${baseUrl}/profile`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#profile-design-hero-btn', { timeout: 15000 });
  await page.waitForTimeout(350);
  await assertNoHorizontalOverflow(page, `${vp.name} Profile`);
  await assertNarrowCompanionVisibleAndInFlow(page, `${vp.name} Profile`);
  await assertBoxInViewport(page, '#profile-back-btn', `${vp.name} Profile Back`);
  await assertBoxInViewport(page, '#profile-design-hero-btn', `${vp.name} Profile Design Hero`);
  await assertBoxInViewport(page, '#profile-preset-avatars-btn', `${vp.name} Profile Preset Avatars`);
  await assertBoxInViewport(page, '.select-hero-btn', `${vp.name} Profile Switch Adventurer`, { checkAll: true });
  await assertBoxInViewport(page, '#profile-choose-pet-btn', `${vp.name} Profile Switch Pet`);
  await assertBoxInViewport(page, '#profile-goto-sanctuary-btn', `${vp.name} Profile Pet Sanctuary`);
  await assertBoxInViewport(page, '#profile-parent-portal-btn', `${vp.name} Profile Parents & Settings`);
  if (SAVE_SCREENSHOTS) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(100);
    await page.screenshot({ path: `/tmp/reflow-${vp.width}-profile.png`, fullPage: false });
  }
  console.log(`  ✅ Profile (${vp.name}): 0px overflow, all Hero Passport controls inside bounds (>=44x44px)`);

  // 3. Dino Workout
  await page.goto(`${baseUrl}/workout`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#btn-mode-circuit', { timeout: 15000 });
  await page.waitForTimeout(350);
  await assertNoHorizontalOverflow(page, `${vp.name} Dino Workout`);
  await assertNarrowCompanionVisibleAndInFlow(page, `${vp.name} Dino Workout`);
  await assertBoxInViewport(page, '#btn-mode-circuit', `${vp.name} Dino Workout Circuit`);
  await assertBoxInViewport(page, '#btn-mode-practice', `${vp.name} Dino Workout Practice`);
  await assertBoxInViewport(page, '#btn-toggle-music', `${vp.name} Dino Workout Music`);
  await assertBoxInViewport(page, '#btn-toggle-voice', `${vp.name} Dino Workout Voice`);
  await assertBoxInViewport(page, '#btn-close-workout', `${vp.name} Dino Workout Close`);
  if (SAVE_SCREENSHOTS) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(100);
    await page.screenshot({ path: `/tmp/reflow-${vp.width}-workout.png`, fullPage: false });
  }
  console.log(`  ✅ Dino Workout (${vp.name}): 0px overflow, mode tabs & audio buttons fully visible`);

  // 4. Dance Party (/arcade)
  await page.goto(`${baseUrl}/arcade`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#arcade-back-dash-btn', { timeout: 15000 });
  await page.waitForTimeout(350);
  await assertNoHorizontalOverflow(page, `${vp.name} Dance Party`);
  await assertNarrowCompanionVisibleAndInFlow(page, `${vp.name} Dance Party`);
  await assertBoxInViewport(page, '#arcade-back-dash-btn', `${vp.name} Dance Party Back`);
  await assertBoxInViewport(page, 'text=ARCADE GAMES', `${vp.name} Dance Party Title Pill`, { minWidth: 0, minHeight: 0 });
  // Coin badge sits inside the top .reflow-toolbar next to #arcade-back-dash-btn
  const coinBadge = page.locator('main .reflow-toolbar').first().locator('div').last();
  const coinBox = await coinBadge.boundingBox();
  assert.ok(coinBox && coinBox.x >= -0.5 && coinBox.x + coinBox.width <= vp.width + 0.5,
    `[${vp.name} Dance Party] Coin badge out of bounds: ${JSON.stringify(coinBox)}`);
  if (SAVE_SCREENSHOTS) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(100);
    await page.screenshot({ path: `/tmp/reflow-${vp.width}-arcade.png`, fullPage: false });
  }
  console.log(`  ✅ Dance Party (${vp.name}): 0px overflow, Back/Title/Coins wrapped cleanly`);

  // 5. Parent Portal (all 5 domains & subtabs)
  await page.click('#header-lock-btn');
  await page.waitForTimeout(300);
  const pinTab = page.locator('#parent-auth-tab-pin');
  if (await pinTab.isVisible().catch(() => false)) {
    await pinTab.click();
    await page.waitForTimeout(150);
  }
  await page.waitForSelector('#parent-pin-input', { timeout: 10000 });
  await page.fill('#parent-pin-input', '1234');
  await page.click('#parent-pin-submit');
  await page.waitForSelector('#admin-tab-bar', { timeout: 15000 });
  await page.waitForTimeout(350);

  // Live Rex must stay hidden on Parent Portal
  assert.equal(await page.locator('#live-rex-floating-btn').count(), 0, `[${vp.name} Parent Portal] Live Rex must be hidden on Parent Portal`);
  assert.equal(await page.locator('#narrow-companion-strip').count(), 0, `[${vp.name} Parent Portal] #narrow-companion-strip must be hidden on Parent Portal`);

  let checkedPanels = 0;
  for (const domain of ADMIN_DOMAINS) {
    const domainBtn = page.locator(`#admin-domain-${domain.domainId}`);
    await domainBtn.waitFor({ state: 'visible', timeout: 10000 });
    await domainBtn.click();
    await page.waitForTimeout(200);
    if (domain.subTabs.length === 0) {
      await assertNoHorizontalOverflow(page, `${vp.name} Parent Portal domain:${domain.domainId}`);
      checkedPanels += 1;
    } else {
      for (const tabId of domain.subTabs) {
        const tabBtn = page.locator(`#admin-tab-${tabId}`);
        await tabBtn.waitFor({ state: 'visible', timeout: 10000 });
        await tabBtn.click();
        await page.waitForTimeout(200);
        await assertNoHorizontalOverflow(page, `${vp.name} Parent Portal domain:${domain.domainId} tab:${tabId}`);
        checkedPanels += 1;
      }
    }
  }
  assert.equal(checkedPanels, 12, `[${vp.name} Parent Portal] Expected to verify all 12 domain panels, checked ${checkedPanels}`);
  if (SAVE_SCREENSHOTS) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(100);
    await page.screenshot({ path: `/tmp/reflow-${vp.width}-parent-portal.png`, fullPage: false });
  }
  console.log(`  ✅ Parent Portal (${vp.name}): 0px overflow across all 5 domains / 12 panels, Live Rex hidden`);

  await context.close();
}

async function runGuestPreviewSuite(browser, baseUrl) {
  const vp = { name: '320x568', width: 320, height: 568 };
  console.log(`\n🧭 Testing Guest Preview reflow at ${vp.name} (${vp.width}x${vp.height})...`);
  const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
  const page = await context.newPage();

  // Bypass UTC curfew with deterministic daytime clock
  await page.clock.install({ time: new Date('2026-06-15T15:00:00Z') });

  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#auth-try-preview-btn', { timeout: 15000 });
  await page.click('#auth-try-preview-btn');
  await page.waitForSelector('#guest-preview-banner', { timeout: 15000 });
  await page.waitForSelector('#guest-preview-nav', { timeout: 15000 });

  for (const route of GUEST_PREVIEW_ROUTES) {
    const tabBtn = page.locator(`#guest-preview-nav [data-preview-view="${route.view}"]`);
    await tabBtn.waitFor({ state: 'visible', timeout: 10000 });
    await tabBtn.click();
    await page.waitForSelector('#guest-preview-banner', { timeout: 10000 });
    await page.waitForTimeout(350);

    const routeLabel = `${vp.name} Guest Preview (${route.view})`;
    await assertNoHorizontalOverflow(page, routeLabel);
    await assertBoxInViewport(page, '[data-purpose="guest-preview-badge"]', `${routeLabel} Badge`, { minWidth: 0, minHeight: 0 });
    await assertBoxInViewport(page, '#header-motion-btn', `${routeLabel} Calm Motion`, { minWidth: 44, minHeight: 44 });
    await assertBoxInViewport(page, '#header-sound-btn', `${routeLabel} Sound Toggle`, { minWidth: 44, minHeight: 44 });
    await assertBoxInViewport(page, '#preview-create-account-btn', `${routeLabel} Create Account CTA`, { minWidth: 44, minHeight: 44 });

    if (SAVE_SCREENSHOTS) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(100);
      await page.screenshot({ path: `/tmp/reflow-320-guest-preview-${route.view}.png`, fullPage: false });
    }
    console.log(`  ✅ Guest Preview ${route.label} (${vp.name}): 0px overflow, banner controls inside [0, 320] (>=44x44px)`);
  }

  await context.close();
}

async function main() {
  const server = await startPreviewServerIfNeeded();
  let browser = null;
  try {
    const launchOpts = {
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu', '--disable-dev-shm-usage']
    };
    if (fs.existsSync(CHROME_PATH)) {
      launchOpts.executablePath = CHROME_PATH;
    }
    browser = await chromium.launch(launchOpts);
    for (const vp of VIEWPORTS) {
      await runViewportSuite(browser, server.url, vp);
    }
    await runGuestPreviewSuite(browser, server.url);
    console.log('\n🎉 ALL 320px & 390px REFLOW REGRESSION CHECKS PASSED!\n');
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    server.stop();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Reflow 320px verification failed:', err);
    process.exit(1);
  });
