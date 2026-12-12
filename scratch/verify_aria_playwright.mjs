import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';

const BASE_URL = process.env.TEST_URL || 'http://127.0.0.1:4173';

async function assertNoConflictingAria(page, label) {
  const conflicts = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('[aria-pressed][aria-selected]'));
    return els.map((el) => el.outerHTML.slice(0, 120));
  });
  assert.equal(conflicts.length, 0, `[${label}] Found elements with both aria-pressed and aria-selected: ${conflicts.join(', ')}`);
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
  });

  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();

  // Seed initialized household + parent unlocked PIN so we can exercise all views cleanly
  await page.addInitScript(() => {
    // Enable mock passkey availability for ParentLockModal dual-tab test when requested
    window.__MOCK_PASSKEY_ENABLED = false;
  });

  console.log(`🌐 Opening ${BASE_URL}...`);
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#app', { timeout: 15000 });

  // Wait for initial render (either landing modal or dashboard)
  await page.waitForTimeout(800);

  // 1. Check LandingAuthModal if shown (or trigger create step)
  const hasLanding = await page.locator('#landing-auth-modal, #choice-create-new-btn, #btn-guest-continue, .landing-avatar-btn').first().isVisible().catch(() => false);
  if (hasLanding) {
    console.log('Checking LandingAuthModal avatar picker...');
    const createBtn = page.locator('#choice-create-new-btn');
    if (await createBtn.isVisible().catch(() => false)) {
      await createBtn.click();
      await page.waitForTimeout(300);
    }
    const avatarGroup = page.locator('[role="group"][aria-label="Choose starter hero avatar"]');
    if (await avatarGroup.isVisible().catch(() => false)) {
      const avatarBtns = avatarGroup.locator('.landing-avatar-btn');
      const count = await avatarBtns.count();
      assert.ok(count >= 4, `Expected >=4 avatar buttons, got ${count}`);
      const pressedCount = await avatarGroup.locator('.landing-avatar-btn[aria-pressed="true"]').count();
      assert.equal(pressedCount, 1, 'Exactly one starter avatar should have aria-pressed="true"');
      // Click second avatar and confirm aria-pressed updates and focus stays
      await avatarBtns.nth(1).click();
      await page.waitForTimeout(200);
      assert.equal(await avatarBtns.nth(1).getAttribute('aria-pressed'), 'true');
      await assertNoConflictingAria(page, 'LandingAuthModal');
      console.log('  ✅ LandingAuthModal avatar picker verified');

      // Launch family to enter main app
      await page.fill('#input-family-name', 'Test Hero Family');
      await page.fill('#input-child-name', 'Leo');
      await page.click('#btn-launch-family');
      await page.waitForTimeout(600);
    } else {
      // If on auth screen, use guest continue if available
      const guestBtn = page.locator('#btn-guest-continue, #auth-skip-btn');
      if (await guestBtn.first().isVisible().catch(() => false)) {
        await guestBtn.first().click();
        await page.waitForTimeout(500);
      }
    }
  }

  // Ensure we are past onboarding by seeding localStorage if still on landing modal
  const stillHasNav = await page.locator('nav[aria-label="Primary navigation"]').isVisible().catch(() => false);
  if (!stillHasNav) {
    await page.evaluate(() => {
      const storageKey = 'little_heroes_adventure_master_v10';
      const raw = localStorage.getItem(storageKey);
      const st = raw ? JSON.parse(raw) : {};
      st.household = {
        ...(st.household || {}),
        isInitialized: true,
        name: 'Test Hero Family',
        syncCode: 'HERO-1234',
        setupStep: 'done'
      };
      st.activeView = 'dashboard';
      localStorage.setItem(storageKey, JSON.stringify(st));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('nav[aria-label="Primary navigation"]', { timeout: 15000 });
  }

  // 2. Dashboard: BottomNav & TopHeader sound toggle
  console.log('Checking Dashboard (BottomNav & TopHeader)...');
  const nav = page.locator('nav[aria-label="Primary navigation"]');
  assert.equal(await nav.count(), 1, 'Expected <nav aria-label="Primary navigation">');
  const navBtns = nav.locator('.nav-tab-btn');
  assert.equal(await navBtns.count(), 5, 'Expected 5 .nav-tab-btn buttons');
  assert.equal(await nav.locator('.nav-tab-btn[aria-current="page"]').count(), 1, 'Exactly one active nav button');
  assert.equal(await nav.locator('.nav-tab-btn[data-nav-id="dashboard"]').getAttribute('aria-current'), 'page');

  const soundBtn = page.locator('#header-sound-btn');
  assert.equal(await soundBtn.getAttribute('role'), 'switch');
  const initialSoundChecked = await soundBtn.getAttribute('aria-checked');
  assert.ok(initialSoundChecked === 'true' || initialSoundChecked === 'false');
  await soundBtn.click();
  await page.waitForTimeout(150);
  const toggledSoundChecked = await page.locator('#header-sound-btn').getAttribute('aria-checked');
  assert.notEqual(toggledSoundChecked, initialSoundChecked, 'Sound switch aria-checked must toggle on click');
  const focusedAfterSound = await page.evaluate(() => document.activeElement?.id);
  assert.equal(focusedAfterSound, 'header-sound-btn', 'Focus must remain on #header-sound-btn after re-render');
  await assertNoConflictingAria(page, 'Dashboard');
  await page.screenshot({ path: '/tmp/aria-dashboard.png', fullPage: false });
  console.log('  ✅ Dashboard BottomNav & TopHeader verified');

  // 3. ShopView: #shop-category-pill-bar (13 .cat-pill-btn)
  console.log('Checking ShopView (#shop-category-pill-bar)...');
  await page.click('.nav-tab-btn[data-nav-id="shop"]');
  await page.waitForSelector('#shop-category-pill-bar', { timeout: 15000 });
  assert.equal(await page.locator('.nav-tab-btn[data-nav-id="shop"]').getAttribute('aria-current'), 'page');
  const pillBar = page.locator('#shop-category-pill-bar');
  assert.equal(await pillBar.getAttribute('role'), 'group');
  assert.ok(await pillBar.getAttribute('aria-label'), 'Shop category pill bar needs aria-label');
  const pills = pillBar.locator('.cat-pill-btn');
  assert.equal(await pills.count(), 13, 'Expected 13 shop category pills');
  assert.equal(await pillBar.locator('.cat-pill-btn[aria-pressed="true"]').count(), 1);
  await pills.nth(2).click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#shop-category-pill-bar .cat-pill-btn').nth(2).getAttribute('aria-pressed'), 'true');
  const focusedPillCat = await page.evaluate(() => document.activeElement?.getAttribute('data-cat'));
  const expectedPillCat = await page.locator('#shop-category-pill-bar .cat-pill-btn').nth(2).getAttribute('data-cat');
  assert.equal(focusedPillCat, expectedPillCat, 'Focus must stay on clicked shop category pill after re-render');
  await assertNoConflictingAria(page, 'ShopView');
  await page.screenshot({ path: '/tmp/aria-shop.png', fullPage: false });
  console.log('  ✅ ShopView verified');

  // 4. HeroHQView: #hq-toggle-night-btn and #hq-cat-tab-bar (6 tabs + keyboard roving tabindex)
  console.log('Checking HeroHQView (#hq-toggle-night-btn & #hq-cat-tab-bar)...');
  await page.click('#header-hero-hq-btn');
  await page.waitForSelector('#hq-toggle-night-btn', { timeout: 15000 });
  const nightBtn = page.locator('#hq-toggle-night-btn');
  const nightBefore = await nightBtn.getAttribute('aria-pressed');
  assert.ok(nightBefore === 'true' || nightBefore === 'false');
  await nightBtn.click();
  await page.waitForTimeout(200);
  const nightAfter = await page.locator('#hq-toggle-night-btn').getAttribute('aria-pressed');
  assert.notEqual(nightAfter, nightBefore, '#hq-toggle-night-btn aria-pressed must flip on click');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'hq-toggle-night-btn');

  // Open Redecorate drawer
  await page.click('#hq-open-redecorate-btn');
  await page.waitForSelector('#hq-cat-tab-bar', { timeout: 10000 });
  const hqTabBar = page.locator('#hq-cat-tab-bar');
  assert.equal(await hqTabBar.getAttribute('role'), 'tablist');
  const hqTabs = hqTabBar.locator('[role="tab"]');
  assert.equal(await hqTabs.count(), 6, 'Expected 6 Hero HQ redecorate tabs');
  assert.equal(await hqTabBar.locator('[role="tab"][aria-selected="true"][tabindex="0"]').count(), 1);
  assert.equal(await hqTabBar.locator('[role="tab"][aria-selected="false"][tabindex="-1"]').count(), 5);

  // Test keyboard navigation (ArrowRight, End, Home, ArrowLeft) + focus preservation
  await hqTabs.first().focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(200);
  const secondHqTabId = await page.locator('#hq-cat-tab-bar [role="tab"]').nth(1).getAttribute('id');
  assert.equal(await page.evaluate(() => document.activeElement?.id), secondHqTabId, 'Focus must move to 2nd HQ tab and survive re-render');
  assert.equal(await page.locator(`#${secondHqTabId}`).getAttribute('aria-selected'), 'true');
  const secondHqControls = await page.locator(`#${secondHqTabId}`).getAttribute('aria-controls');
  assert.equal(await page.locator(`#${secondHqControls}[role="tabpanel"]`).getAttribute('aria-labelledby'), secondHqTabId);

  await page.keyboard.press('End');
  await page.waitForTimeout(200);
  const lastHqTabId = await page.locator('#hq-cat-tab-bar [role="tab"]').last().getAttribute('id');
  assert.equal(await page.evaluate(() => document.activeElement?.id), lastHqTabId, 'End key must move focus to last HQ tab');

  await page.keyboard.press('Home');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'hq-cat-tab-themes', 'Home key must move focus to first HQ tab');

  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.activeElement?.id), lastHqTabId, 'ArrowLeft must wrap from first to last HQ tab');

  await assertNoConflictingAria(page, 'HeroHQView');
  await page.screenshot({ path: '/tmp/aria-hero-hq.png', fullPage: false });
  await page.click('#hq-close-redecorate-btn');
  await page.waitForTimeout(150);
  console.log('  ✅ HeroHQView verified');

  // 5. WorldAdventureMapView: #world-map-tab-bar (#tab-btn-path & #tab-btn-island)
  console.log('Checking WorldAdventureMapView (#tab-btn-path & #tab-btn-island)...');
  await page.click('.nav-tab-btn[data-nav-id="quest_map"]');
  await page.waitForSelector('#world-map-tab-bar', { timeout: 15000 });
  assert.equal(await page.locator('#world-map-tab-bar').getAttribute('role'), 'tablist');
  assert.equal(await page.locator('#tab-btn-path').getAttribute('role'), 'tab');
  assert.equal(await page.locator('#tab-btn-island').getAttribute('role'), 'tab');
  assert.equal(await page.locator('#tab-btn-path').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#tab-btn-path').getAttribute('tabindex'), '0');
  assert.equal(await page.locator('#tab-btn-island').getAttribute('tabindex'), '-1');
  assert.equal(await page.locator('#world-map-tabpanel-path[role="tabpanel"]').getAttribute('aria-labelledby'), 'tab-btn-path');

  await page.locator('#tab-btn-path').focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'tab-btn-island', 'ArrowRight must focus #tab-btn-island across re-render');
  assert.equal(await page.locator('#tab-btn-island').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#world-map-tabpanel-island[role="tabpanel"]').getAttribute('aria-labelledby'), 'tab-btn-island');

  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'tab-btn-path', 'ArrowLeft must focus #tab-btn-path across re-render');
  await assertNoConflictingAria(page, 'WorldAdventureMapView');
  await page.screenshot({ path: '/tmp/aria-world-map.png', fullPage: false });
  console.log('  ✅ WorldAdventureMapView verified');

  // 6. BedtimeStoryView: #toggle-story-lullaby-btn & #view-bookshelf-tab-btn
  console.log('Checking BedtimeStoryView toggles...');
  await page.click('#header-bedtime-btn');
  await page.waitForSelector('#toggle-story-lullaby-btn', { timeout: 15000 });
  const lullabyBefore = await page.locator('#toggle-story-lullaby-btn').getAttribute('aria-pressed');
  assert.ok(lullabyBefore === 'true' || lullabyBefore === 'false');
  await page.click('#toggle-story-lullaby-btn');
  await page.waitForTimeout(200);
  assert.notEqual(await page.locator('#toggle-story-lullaby-btn').getAttribute('aria-pressed'), lullabyBefore);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'toggle-story-lullaby-btn');

  const shelfBefore = await page.locator('#view-bookshelf-tab-btn').getAttribute('aria-pressed');
  assert.equal(shelfBefore, 'false');
  await page.click('#view-bookshelf-tab-btn');
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#view-bookshelf-tab-btn').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'view-bookshelf-tab-btn');
  await assertNoConflictingAria(page, 'BedtimeStoryView');
  console.log('  ✅ BedtimeStoryView verified');

  // 7. ParentLockModal: open parent lock modal, verify PIN gate (and test dual-tab ARIA when passkey is available)
  console.log('Checking ParentLockModal...');
  await page.click('#bedtime-back-btn');
  await page.waitForSelector('#header-lock-btn', { timeout: 10000 });
  // Stub PublicKeyCredential so isPlatformPasskeyAvailable() returns true and renders both Fingerprint + PIN tabs
  await page.evaluate(() => {
    window.PublicKeyCredential = class {};
    window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = async () => true;
    localStorage.setItem('lh_passkey_credential_id', 'mock-cred-id');
  });
  await page.click('#header-lock-btn');
  await page.waitForSelector('#parent-modal-backdrop', { timeout: 10000 });
  const authTabBar = page.locator('#parent-auth-tab-bar');
  if (await authTabBar.isVisible().catch(() => false)) {
    assert.equal(await authTabBar.getAttribute('role'), 'tablist');
    const authTabs = authTabBar.locator('[role="tab"]');
    assert.equal(await authTabs.count(), 2);
    await authTabs.first().focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'parent-auth-tab-pin');
    assert.equal(await page.locator('#parent-auth-tab-pin').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#parent-auth-tabpanel-pin[role="tabpanel"]').getAttribute('aria-labelledby'), 'parent-auth-tab-pin');
    console.log('  ✅ ParentLockModal dual-tab keyboard & ARIA verified');
  } else {
    console.log('  ℹ️ ParentLockModal single-tab mode (no passkey on HTTP)');
  }

  // Unlock Parent Portal with default PIN 1234
  const pinInput = page.locator('#parent-pin-input');
  if (await pinInput.isVisible().catch(() => false)) {
    await pinInput.fill('1234');
    await page.click('#parent-pin-submit');
    await page.waitForSelector('#admin-tab-bar', { timeout: 15000 });
  } else {
    // Switch to PIN tab if Fingerprint was active
    const pinTab = page.locator('#parent-auth-tab-pin');
    if (await pinTab.isVisible().catch(() => false)) {
      await pinTab.click();
      await page.waitForSelector('#parent-pin-input', { timeout: 5000 });
      await page.fill('#parent-pin-input', '1234');
      await page.click('#parent-pin-submit');
      await page.waitForSelector('#admin-tab-bar', { timeout: 15000 });
    }
  }

  // 8. ParentPortalView: #admin-tab-bar (12 tabs + keyboard roving tabindex), screentime toggle, settings groups & toggles
  console.log('Checking ParentPortalView (#admin-tab-bar & settings controls)...');
  const adminTabBar = page.locator('#admin-tab-bar');
  assert.equal(await adminTabBar.getAttribute('role'), 'tablist');
  const adminTabs = adminTabBar.locator('[role="tab"]');
  assert.equal(await adminTabs.count(), 12, 'Expected 12 Parent Portal admin tabs');
  assert.equal(await adminTabBar.locator('[role="tab"][aria-selected="true"][tabindex="0"]').count(), 1);
  assert.equal(await adminTabBar.locator('[role="tab"][aria-selected="false"][tabindex="-1"]').count(), 11);

  // Keyboard ArrowRight -> screentime tab
  await page.locator('#admin-tab-approvals').focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'admin-tab-screentime', 'ArrowRight must focus screentime tab across re-render');
  assert.equal(await page.locator('#admin-tab-screentime').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#admin-tabpanel-screentime[role="tabpanel"]').getAttribute('aria-labelledby'), 'admin-tab-screentime');

  // Check .admin-screentime-toggle-btn
  const stToggle = page.locator('.admin-screentime-toggle-btn').first();
  const stBefore = await stToggle.getAttribute('aria-pressed');
  assert.ok(stBefore === 'true' || stBefore === 'false');
  await stToggle.click();
  await page.waitForTimeout(200);
  assert.notEqual(await page.locator('.admin-screentime-toggle-btn').first().getAttribute('aria-pressed'), stBefore);

  // Keyboard End -> settings tab (last tab)
  await page.locator('#admin-tab-screentime').focus();
  await page.keyboard.press('End');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'admin-tab-settings', 'End key must jump to settings tab');
  assert.equal(await page.locator('#admin-tabpanel-settings[role="tabpanel"]').getAttribute('aria-labelledby'), 'admin-tab-settings');

  // Check .kid-diff-btn toggle group
  const diffBtn = page.locator('.kid-diff-btn').first();
  const diffGroup = page.locator('[role="group"]:has(.kid-diff-btn)').first();
  assert.ok(await diffGroup.getAttribute('aria-label'), 'Difficulty group needs aria-label');
  const diffBefore = await diffBtn.getAttribute('aria-pressed');
  assert.ok(diffBefore === 'true' || diffBefore === 'false');

  // Check .ar-duration-btn toggle group
  const durGroup = page.locator('[role="group"][aria-label="Toothbrush battle length"]');
  assert.equal(await durGroup.locator('.ar-duration-btn').count(), 3);
  assert.equal(await durGroup.locator('.ar-duration-btn[aria-pressed="true"]').count(), 1);
  await durGroup.locator('.ar-duration-btn[data-duration="180"]').click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.ar-duration-btn[data-duration="180"]').getAttribute('aria-pressed'), 'true');

  // Check .hygiene-reminder-toggle-btn
  const hygBtn = page.locator('.hygiene-reminder-toggle-btn').first();
  const hygBefore = await hygBtn.getAttribute('aria-pressed');
  assert.ok(hygBefore === 'true' || hygBefore === 'false');
  await hygBtn.click();
  await page.waitForTimeout(200);
  assert.notEqual(await page.locator('.hygiene-reminder-toggle-btn').first().getAttribute('aria-pressed'), hygBefore);

  // Check .lock-option-toggle-btn (biometrics switch)
  const bioSwitch = page.locator('.lock-option-toggle-btn[data-lock-toggle="biometrics"]');
  assert.equal(await bioSwitch.getAttribute('role'), 'switch');
  const bioBefore = await bioSwitch.getAttribute('aria-checked');
  assert.ok(bioBefore === 'true' || bioBefore === 'false');
  await bioSwitch.click();
  await page.waitForTimeout(200);
  assert.notEqual(await page.locator('.lock-option-toggle-btn[data-lock-toggle="biometrics"]').getAttribute('aria-checked'), bioBefore);

  // Check #admin-rex-autolisten-toggle (Rex auto-wake switch)
  const rexSwitch = page.locator('#admin-rex-autolisten-toggle');
  assert.equal(await rexSwitch.getAttribute('role'), 'switch');
  const rexBefore = await rexSwitch.getAttribute('aria-checked');
  assert.ok(rexBefore === 'true' || rexBefore === 'false');
  await rexSwitch.click();
  await page.waitForTimeout(200);
  assert.notEqual(await page.locator('#admin-rex-autolisten-toggle').getAttribute('aria-checked'), rexBefore);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'admin-rex-autolisten-toggle');

  await assertNoConflictingAria(page, 'ParentPortalView');
  await page.screenshot({ path: '/tmp/aria-parent-portal.png', fullPage: false });
  console.log('  ✅ ParentPortalView verified');

  await browser.close();
  console.log('\n🎉 ALL PLAYWRIGHT ARIA & ROVING TABINDEX CHECKS PASSED!\n');
}

main().catch((err) => {
  console.error('❌ Playwright ARIA verification failed:', err);
  process.exit(1);
});
