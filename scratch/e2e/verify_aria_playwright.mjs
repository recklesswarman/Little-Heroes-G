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
  await page.clock.install({ time: new Date('2026-06-15T18:00:00Z') });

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

  // 1. Check LandingAuthModal Google/Email tablist & avatar picker if shown
  const hasLanding = await page.locator('#landing-auth-modal, #auth-method-tablist, #choice-create-new-btn, #btn-guest-continue, .landing-avatar-btn').first().isVisible().catch(() => false);
  if (hasLanding) {
    const authTablist = page.locator('#auth-method-tablist');
    if (await authTablist.isVisible().catch(() => false)) {
      console.log('Checking LandingAuthModal Google/Email tablist...');
      assert.equal(await authTablist.getAttribute('role'), 'tablist');
      assert.equal(await page.locator('#auth-tab-google').getAttribute('aria-selected'), 'true');
      assert.equal(await page.locator('#auth-tab-google').getAttribute('tabindex'), '0');
      assert.equal(await page.locator('#auth-tab-google').getAttribute('aria-controls'), 'auth-tabpanel-google');
      assert.equal(await page.locator('#auth-tab-email').getAttribute('tabindex'), '-1');
      assert.equal(await page.locator('#auth-tab-email').getAttribute('aria-controls'), 'auth-tabpanel-email');
      assert.equal(await page.locator('#auth-tabpanel-google[role="tabpanel"]').getAttribute('aria-labelledby'), 'auth-tab-google');

      await page.locator('#auth-tab-google').focus();
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'auth-tab-email', 'ArrowRight must focus #auth-tab-email across re-render');
      assert.equal(await page.locator('#auth-tab-email').getAttribute('aria-selected'), 'true');
      assert.equal(await page.locator('#auth-tabpanel-email[role="tabpanel"]').getAttribute('aria-labelledby'), 'auth-tab-email');
      await page.screenshot({ path: '/tmp/aria-landing-auth.png', fullPage: false });

      await page.keyboard.press('Home');
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'auth-tab-google', 'Home must focus #auth-tab-google');
      await page.keyboard.press('End');
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'auth-tab-email', 'End must focus #auth-tab-email');
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'auth-tab-google', 'ArrowLeft must focus #auth-tab-google');
      await assertNoConflictingAria(page, 'LandingAuthModal-tablist');
      console.log('  ✅ LandingAuthModal Google/Email tablist verified');
    }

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
  const stillHasModal = await page.locator('[role="dialog"][aria-modal="true"]').first().isVisible().catch(() => false);
  if (!stillHasNav || stillHasModal) {
    await page.evaluate(() => {
      const storageKey = 'little_heroes_adventure_master_v10';
      const raw = localStorage.getItem(storageKey);
      const st = raw ? JSON.parse(raw) : {};
      st.household = {
        ...(st.household || {}),
        isInitialized: true,
        name: 'Test Hero Family',
        syncCode: '',
        setupStep: 'done',
        onboardingStage: 'completed'
      };
      st.activeView = 'dashboard';
      st.settings = { ...(st.settings || {}), bedtimeCurfewEnabled: false };
      if (Array.isArray(st.heroes) && st.heroes.length > 0) {
        st.heroes = st.heroes.map((h) => ({ ...h, hasCompletedOnboarding: true }));
      } else {
        st.heroes = [{ id: 'hero_1', name: 'Leo', xp: 120, coins: 50, level: 2, hasCompletedOnboarding: true }];
      }
      st.selectedHeroId = st.heroes[0].id;
      st.selectedHero = { ...(st.selectedHero || st.heroes[0]), hasCompletedOnboarding: true };
      st.bedtimeStoryLibrary = [
        {
          id: 'pw-story-1',
          heroId: st.heroes[0].id,
          title: 'Moonbeam Explorer',
          realmName: 'Starlight Valley',
          realmEmoji: '🌌',
          isFavorite: false,
          savedAt: Date.now(),
          acts: [{ title: 'Chapter 1', text: 'A peaceful journey across the stars.' }]
        }
      ];
      localStorage.setItem(storageKey, JSON.stringify(st));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('nav[aria-label="Primary navigation"]', { timeout: 15000 });
    await page.waitForTimeout(400);
    // Dismiss any incidental welcome/modal overlay if open
    for (let i = 0; i < 3; i++) {
      const openDialog = page.locator('[role="dialog"][aria-modal="true"]');
      if (await openDialog.count() === 0) break;
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    }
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

  // 3. ShopView: #shop-mode-switcher + #shop-category-pill-bar (5 .cat-pill-btn in Digital Gear mode)
  console.log('Checking ShopView (#shop-mode-switcher & #shop-category-pill-bar)...');
  await page.click('.nav-tab-btn[data-nav-id="shop"]');
  await page.waitForSelector('#shop-mode-switcher', { timeout: 15000 });
  assert.equal(await page.locator('.nav-tab-btn[data-nav-id="shop"]').getAttribute('aria-current'), 'page');
  await assertNoConflictingAria(page, 'ShopView (Real-Life)');
  await page.click('#shop-mode-tab-digital');
  await page.waitForSelector('#shop-category-pill-bar', { timeout: 15000 });
  const pillBar = page.locator('#shop-category-pill-bar');
  assert.equal(await pillBar.getAttribute('role'), 'group');
  assert.ok(await pillBar.getAttribute('aria-label'), 'Shop category pill bar needs aria-label');
  const pills = pillBar.locator('.cat-pill-btn');
  assert.equal(await pills.count(), 5, 'Expected 5 shop digital filter pills');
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

  // 6. BedtimeStoryView: toggles (lullaby, narration, realm, moral, bookshelf filters, favorites)
  console.log('Checking BedtimeStoryView toggles...');
  await page.click('#header-bedtime-btn');
  await page.waitForSelector('#toggle-story-lullaby-btn', { timeout: 15000 });
  const lullabyBefore = await page.locator('#toggle-story-lullaby-btn').getAttribute('aria-pressed');
  assert.ok(lullabyBefore === 'true' || lullabyBefore === 'false');
  await page.click('#toggle-story-lullaby-btn');
  await page.waitForTimeout(200);
  assert.notEqual(await page.locator('#toggle-story-lullaby-btn').getAttribute('aria-pressed'), lullabyBefore);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'toggle-story-lullaby-btn');

  // Narration mode toggle group
  await page.click('#toggle-narration-parent');
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#toggle-narration-parent').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#toggle-narration-rex').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'toggle-narration-parent');

  // Realm & moral toggle groups
  const secondRealm = page.locator('[data-select-realm]').nth(1);
  const secondRealmId = await secondRealm.getAttribute('data-select-realm');
  await secondRealm.click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator(`[data-select-realm="${secondRealmId}"]`).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-select-realm')), secondRealmId);

  const secondMoral = page.locator('[data-select-moral]').nth(1);
  const secondMoralId = await secondMoral.getAttribute('data-select-moral');
  await secondMoral.click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator(`[data-select-moral="${secondMoralId}"]`).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-select-moral')), secondMoralId);
  await page.screenshot({ path: '/tmp/aria-bedtime.png', fullPage: false });

  // Saved Stories tab filters & icon-only favorite toggle
  const shelfBefore = await page.locator('#bedtime-tab-saved').getAttribute('aria-selected');
  assert.equal(shelfBefore, 'false');
  await page.click('#bedtime-tab-saved');
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#bedtime-tab-saved').getAttribute('aria-selected'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'bedtime-tab-saved');

  assert.equal(await page.locator('#filter-bookshelf-all').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#filter-bookshelf-favs').getAttribute('aria-pressed'), 'false');
  const favBtn = page.locator('[data-toggle-fav="pw-story-1"]');
  const favLabelBefore = await favBtn.getAttribute('aria-label');
  assert.ok(favLabelBefore && favLabelBefore.includes('Moonbeam Explorer'), `Expected descriptive aria-label on fav button, got ${favLabelBefore}`);
  assert.equal(await favBtn.getAttribute('aria-pressed'), 'false');
  await favBtn.click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('[data-toggle-fav="pw-story-1"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-toggle-fav')), 'pw-story-1');

  await page.click('#filter-bookshelf-favs');
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#filter-bookshelf-favs').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#filter-bookshelf-all').getAttribute('aria-pressed'), 'false');
  await assertNoConflictingAria(page, 'BedtimeStoryView');
  console.log('  ✅ BedtimeStoryView verified');

  // 6b. StoryLibraryView (/story-library): verify .story-library-read-link Label in Name (WCAG 2.2 SC 2.5.3)
  console.log('Checking StoryLibraryView (/story-library) read link Label in Name...');
  await page.click('#bookshelf-open-picture-books-btn');
  await page.waitForSelector('.story-library-read-link', { timeout: 15000 });
  await page.waitForTimeout(300);
  assert.equal(new URL(page.url()).pathname, '/story-library', 'Expected navigation to /story-library');

  const readLinkAudit = await page.evaluate(() => {
    const normalize = (str) => String(str || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const getVisibleText = (root) => {
      let text = '';
      const walk = (node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          text += node.nodeValue || '';
          return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const el = node;
        if (el.getAttribute('aria-hidden') === 'true') return;
        if (el.classList.contains('sr-only') || el.classList.contains('material-symbols-outlined')) return;
        for (const child of el.childNodes) walk(child);
      };
      walk(root);
      return text.replace(/\s+/g, ' ').trim();
    };

    const links = Array.from(document.querySelectorAll('a.story-library-read-link'));
    const checked = [];
    const violations = [];
    for (const link of links) {
      const visibleText = getVisibleText(link);
      if (!/[a-z0-9]/i.test(visibleText)) continue;
      const ariaLabel = link.getAttribute('aria-label');
      const normVisible = normalize(visibleText);
      const normAria = ariaLabel !== null ? normalize(ariaLabel) : null;
      checked.push({ visibleText, ariaLabel });
      if (normAria !== null && !normAria.startsWith(normVisible)) {
        violations.push(`aria-label "${ariaLabel}" does not start with visible text "${visibleText}"`);
      }
      if (normVisible === 'read on storyweaver' && (!ariaLabel || !ariaLabel.includes('(opens in a new tab)'))) {
        violations.push(`Read on StoryWeaver link missing new-tab notice in aria-label "${ariaLabel}"`);
      }
    }
    return { total: links.length, checked, violations };
  });

  assert.ok(
    readLinkAudit.checked.length > 0,
    `Expected rendered .story-library-read-link anchors with visible text on /story-library, found 0 (total=${readLinkAudit.total})`
  );
  assert.equal(
    readLinkAudit.violations.length,
    0,
    `StoryLibraryView SC 2.5.3 violations:\n  - ${readLinkAudit.violations.join('\n  - ')}`
  );

  // Run axe-core label-content-name-mismatch rule when axe-core is available in the environment
  let axeSource = null;
  try {
    const axeMod = await import('axe-core');
    axeSource = axeMod.source || axeMod.default?.source || null;
  } catch (err) {
    console.log(`  ℹ️ axe-core package not installed (${err.code || err.message}); DOM SC 2.5.3 audit passed`);
  }
  if (axeSource) {
    await page.addScriptTag({ content: axeSource });
    const axeResults = await page.evaluate(async () => {
      return window.axe.run(document, { runOnly: ['label-content-name-mismatch'] });
    });
    assert.equal(
      axeResults.violations.length,
      0,
      `axe-core label-content-name-mismatch violations on /story-library: ${JSON.stringify(axeResults.violations.map((v) => v.nodes.map((n) => n.html)))}`
    );
  }

  await assertNoConflictingAria(page, 'StoryLibraryView');
  await page.screenshot({ path: '/tmp/aria-story-library.png', fullPage: false });
  await page.click('#story-library-back-btn');
  await page.waitForSelector('#bedtime-back-btn', { timeout: 10000 });
  console.log(`  ✅ StoryLibraryView verified (${readLinkAudit.checked.length} read links checked)`);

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

  // Unlock Parent Portal with PIN 1234, or create a PIN in first-time setup
  const setupInput = page.locator('#parent-pin-setup-input');
  const createPin = async () => {
    await setupInput.fill('5921');
    await page.fill('#parent-pin-confirm-input', '5921');
    await page.click('#parent-pin-setup-submit');
  };
  const pinInput = page.locator('#parent-pin-input');
  if (await setupInput.isVisible().catch(() => false)) {
    await createPin();
    await page.waitForSelector('#admin-tab-bar', { timeout: 15000 });
  } else if (await pinInput.isVisible().catch(() => false)) {
    await pinInput.fill('1234');
    await page.click('#parent-pin-submit');
    await page.waitForSelector('#admin-tab-bar', { timeout: 15000 });
  } else {
    // Switch to PIN tab if Fingerprint was active
    const pinTab = page.locator('#parent-auth-tab-pin');
    if (await pinTab.isVisible().catch(() => false)) {
      await pinTab.click();
      await page.waitForTimeout(200);
      if (await setupInput.isVisible().catch(() => false)) {
        await createPin();
      } else {
        await page.waitForSelector('#parent-pin-input', { timeout: 5000 });
        await page.fill('#parent-pin-input', '1234');
        await page.click('#parent-pin-submit');
      }
      await page.waitForSelector('#admin-tab-bar', { timeout: 15000 });
    }
  }

  // 8. ParentPortalView: 5-domain nav, #admin-subtab-bar, SettingsTabPanel 5-section keyboard nav, ParentStudioView toggles, HouseholdLinkModal
  console.log('Checking ParentPortalView (#admin-tab-bar, #admin-subtab-bar, SettingsTabPanel & ParentStudioView)...');
  const adminTabBar = page.locator('#admin-tab-bar');
  assert.equal(await adminTabBar.locator('.admin-tab-btn').count(), 5, 'Expected 5 Parent Portal domain buttons');
  assert.equal(await adminTabBar.locator('.admin-tab-btn[aria-current="page"]').count(), 1);

  // Switch to Safety & Screen Time domain (#admin-domain-safety) -> #admin-subtab-bar (screentime, rex, story, security)
  await page.click('#admin-domain-safety');
  await page.waitForSelector('#admin-subtab-bar', { timeout: 10000 });
  const adminSubTabBar = page.locator('#admin-subtab-bar');
  assert.equal(await adminSubTabBar.getAttribute('role'), 'tablist');
  assert.equal(await adminSubTabBar.locator('[role="tab"]').count(), 4, 'Expected 4 Safety & Screen Time sibling sub-tabs');
  assert.equal(await adminSubTabBar.locator('[role="tab"][aria-selected="true"][tabindex="0"]').count(), 1);
  assert.equal(await page.locator('#admin-tab-screentime').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#admin-tabpanel-screentime[role="tabpanel"]').getAttribute('aria-labelledby'), 'admin-tab-screentime');
  assert.equal(await page.locator('#settings-section-tabs').count(), 0, 'Third-level #settings-section-tabs pill bar must be removed');

  // Check .admin-screentime-toggle-btn
  const stToggle = page.locator('.admin-screentime-toggle-btn').first();
  const stBefore = await stToggle.getAttribute('aria-pressed');
  assert.ok(stBefore === 'true' || stBefore === 'false');
  await stToggle.click();
  await page.waitForTimeout(200);
  assert.notEqual(await page.locator('.admin-screentime-toggle-btn').first().getAttribute('aria-pressed'), stBefore);

  // Cycle all 4 Safety & Screen Time sibling sub-tabs via ArrowRight, ArrowLeft, Home, End with wrapping and focus retention
  await page.locator('#admin-tab-screentime').focus();
  const expectedOrder = ['rex', 'story', 'security', 'screentime'];
  for (const nextId of expectedOrder) {
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => document.activeElement?.id), `admin-tab-${nextId}`, `ArrowRight must focus admin-tab-${nextId}`);
    assert.equal(await page.locator(`#admin-tab-${nextId}`).getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator(`#admin-tabpanel-${nextId}[role="tabpanel"]`).getAttribute('aria-labelledby'), `admin-tab-${nextId}`);
    assert.equal(await page.locator('#settings-section-tabs').count(), 0, 'Third-level #settings-section-tabs must remain absent');
  }
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'admin-tab-security', 'ArrowLeft must wrap to security');
  await page.keyboard.press('Home');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'admin-tab-screentime', 'Home must jump to screentime');
  await page.keyboard.press('End');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'admin-tab-security', 'End must jump to security');
  await page.screenshot({ path: '/tmp/aria-settings-tabs.png', fullPage: false });
  console.log('  ✅ Safety & Screen Time 4-subtab keyboard navigation verified');

  // Open lazy-loaded ParentStudioView via #admin-open-studio-header-btn (.studio-lighting-btn & .studio-dye-btn)
  await page.click('#admin-open-studio-header-btn');
  await page.waitForSelector('.studio-lighting-btn', { timeout: 10000 });

  const lightingGroup = page.locator('[role="group"][aria-label="Studio lighting preset"]');
  assert.equal(await lightingGroup.count(), 1);
  const secondLight = lightingGroup.locator('.studio-lighting-btn').nth(1);
  const secondLightKey = await secondLight.getAttribute('data-lighting');
  await secondLight.click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator(`.studio-lighting-btn[data-lighting="${secondLightKey}"]`).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-lighting')), secondLightKey);

  const dyeGroup = page.locator('[role="group"][aria-label="Hero gear dye color"]');
  assert.equal(await dyeGroup.count(), 1);
  const dyeBtns = dyeGroup.locator('.studio-dye-btn');
  const dyeCount = await dyeBtns.count();
  assert.ok(dyeCount >= 4, `Expected >=4 dye swatches, got ${dyeCount}`);
  const dyeLabel = await dyeBtns.nth(1).getAttribute('aria-label');
  assert.ok(dyeLabel && dyeLabel.includes('dye color'), `Expected aria-label on dye swatch, got ${dyeLabel}`);
  await dyeBtns.nth(1).click();
  await page.waitForTimeout(150);
  assert.equal(await dyeBtns.nth(1).getAttribute('aria-pressed'), 'true');
  assert.equal(await dyeGroup.locator('.studio-dye-btn[aria-pressed="true"]').count(), 1);
  await assertNoConflictingAria(page, 'ParentStudioView');
  await page.screenshot({ path: '/tmp/aria-studio-toggles.png', fullPage: false });
  console.log('  ✅ ParentStudioView lighting & dye toggles verified');

  // 9. HouseholdLinkModal Google/Email tablist keyboard navigation
  console.log('Checking HouseholdLinkModal Google/Email tablist...');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('open-household-modal')));
  await page.waitForSelector('#household-auth-tablist', { timeout: 10000 });
  assert.equal(await page.locator('#household-auth-tablist').getAttribute('role'), 'tablist');
  assert.equal(await page.locator('#household-tab-google').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#household-tab-google').getAttribute('aria-controls'), 'household-tabpanel-google');
  assert.equal(await page.locator('#household-tabpanel-google[role="tabpanel"]').getAttribute('aria-labelledby'), 'household-tab-google');

  await page.locator('#household-tab-google').focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'household-tab-email', 'ArrowRight must focus #household-tab-email across re-render');
  assert.equal(await page.locator('#household-tab-email').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#household-tabpanel-email[role="tabpanel"]').getAttribute('aria-labelledby'), 'household-tab-email');
  await page.screenshot({ path: '/tmp/aria-household-modal.png', fullPage: false });

  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'household-tab-google', 'ArrowLeft must focus #household-tab-google across re-render');
  await assertNoConflictingAria(page, 'HouseholdLinkModal');
  console.log('  ✅ HouseholdLinkModal verified');

  await browser.close();
  console.log('\n🎉 ALL PLAYWRIGHT ARIA & ROVING TABINDEX CHECKS PASSED!\n');
}

main().catch((err) => {
  console.error('❌ Playwright ARIA verification failed:', err);
  process.exit(1);
});
