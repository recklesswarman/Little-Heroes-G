/**
 * Regression verification suite for 44x44px touch targets across all onboarding surfaces:
 *   1. Household Setup Step 1 (LandingAuthModal create step 1 + sibling removal)
 *   2. Household Setup Step 2 (LandingAuthModal create step 2 + HeroPersonalizationPanel + custom interest)
 *   3. Family Handoff (LandingAuthModal handoff + quick-add sibling)
 *   4. Deferred-sibling Onboarding Step 2 (OnboardingWizardModal + #onboarding-skip-btn)
 *   5. Parent Portal Quick Family Setup (ParentPortalView checklist buttons)
 *   6. Parent Portal Add Kid modal (ParentPortalView reusing HeroPersonalizationPanel)
 *
 * Usage:
 *   node scratch/verify_onboarding_touch_targets.mjs [--screenshots-dir=/tmp]
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { findChromeExecutable } from '../scripts/verify_touch_targets.mjs';
import { OFFLINE_BROWSER_ARGS } from './_offline_guard.mjs';

const ROOT = process.cwd();
const STORAGE_KEY = 'little_heroes_adventure_master_v10';
const MIN_TOUCH = 44;
const EPS = 0.5;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.glb': 'model/gltf-binary'
};

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

console.log('Verifying 44x44px touch targets across onboarding controls...\n');

// ---------------------------------------------------------------------------
// 1. Static source assertions across all 4 onboarding components
// ---------------------------------------------------------------------------
{
  const hpSrc = read('src/components/HeroPersonalizationPanel.js');
  assert.match(
    hpSrc,
    /class="hp-reading-btn[^"]*\bmin-h-\[44px\][^"]*\bmin-w-\[44px\]/,
    'HeroPersonalizationPanel.js must enforce min-h-[44px] min-w-[44px] on .hp-reading-btn'
  );
  assert.match(
    hpSrc,
    /class="hp-habit-chip[^"]*\bmin-h-\[44px\][^"]*\bmin-w-\[44px\]/,
    'HeroPersonalizationPanel.js must enforce min-h-[44px] min-w-[44px] on .hp-habit-chip'
  );
  assert.match(
    hpSrc,
    /class="hp-interest-chip[^"]*\bmin-h-\[44px\][^"]*\bmin-w-\[44px\]/,
    'HeroPersonalizationPanel.js must enforce min-h-[44px] min-w-[44px] on .hp-interest-chip'
  );
  assert.match(
    hpSrc,
    /class="hp-remove-interest-chip[^"]*\bmin-h-\[44px\][^"]*\bmin-w-\[44px\]/,
    'HeroPersonalizationPanel.js must enforce min-h-[44px] min-w-[44px] on .hp-remove-interest-chip'
  );
  assert.match(
    hpSrc,
    /class="hp-add-interest-toggle[^"]*\bmin-h-\[44px\][^"]*\bmin-w-\[44px\]/,
    'HeroPersonalizationPanel.js must enforce min-h-[44px] min-w-[44px] on .hp-add-interest-toggle'
  );
  assert.match(
    hpSrc,
    /id="\$\{escapeHtml\(idPrefix\)\}-custom-interest-input"[\s\S]*?class="[^"]*\bmin-h-\[44px\]/,
    'HeroPersonalizationPanel.js must enforce min-h-[44px] on custom interest text input'
  );
  assert.match(
    hpSrc,
    /id="\$\{escapeHtml\(idPrefix\)\}-custom-interest-submit"[\s\S]*?class="[^"]*\bmin-h-\[44px\][^"]*\bmin-w-\[44px\]/,
    'HeroPersonalizationPanel.js must enforce min-h-[44px] min-w-[44px] on custom interest submit button'
  );

  const landingSrc = read('src/components/LandingAuthModal.js');
  assert.match(
    landingSrc,
    /id="\$\{topBackId\}"[^>]*class="[^"]*\bmin-h-\[44px\][^"]*\bmin-w-\[44px\]/,
    'LandingAuthModal.js must enforce min-h-[44px] min-w-[44px] on top Back button'
  );
  assert.match(
    landingSrc,
    /id="btn-add-setup-child"[^>]*class="[^"]*\bmin-h-\[44px\][^"]*\bmin-w-\[44px\]/,
    'LandingAuthModal.js must enforce min-h-[44px] min-w-[44px] on #btn-add-setup-child'
  );
  assert.match(
    landingSrc,
    /class="landing-remove-child-btn[^"]*\bw-11\b[^"]*\bh-11\b[^"]*\bmin-w-\[44px\][^"]*\bmin-h-\[44px\]/,
    'LandingAuthModal.js must size .landing-remove-child-btn to at least 44x44px'
  );
  assert.match(
    landingSrc,
    /id="handoff-skip-btn"[\s\S]*?class="[^"]*\bmin-h-\[44px\][^"]*\bmin-w-\[44px\]/,
    'LandingAuthModal.js must enforce min-h-[44px] min-w-[44px] on #handoff-skip-btn'
  );
  assert.match(
    landingSrc,
    /id="handoff-add-child-chip-btn"[\s\S]*?class="[^"]*\bmin-h-\[44px\][^"]*\bmin-w-\[44px\]/,
    'LandingAuthModal.js must enforce min-h-[44px] min-w-[44px] on #handoff-add-child-chip-btn'
  );
  assert.match(
    landingSrc,
    /id="handoff-quick-add-name"[\s\S]*?class="[^"]*\bmin-h-\[44px\]/,
    'LandingAuthModal.js must enforce min-h-[44px] on #handoff-quick-add-name'
  );
  assert.match(
    landingSrc,
    /id="handoff-quick-add-form"[\s\S]*?<button type="submit" class="[^"]*\bmin-h-\[44px\][^"]*\bmin-w-\[44px\]/,
    'LandingAuthModal.js must enforce min-h-[44px] min-w-[44px] on handoff quick-add submit button'
  );
  assert.match(
    landingSrc,
    /id="handoff-install-app-btn"[\s\S]*?class="[^"]*\bmin-h-\[44px\][^"]*\bmin-w-\[44px\]/,
    'LandingAuthModal.js must enforce min-h-[44px] min-w-[44px] on #handoff-install-app-btn'
  );

  const wizardSrc = read('src/components/OnboardingWizardModal.js');
  assert.match(
    wizardSrc,
    /id="onboarding-skip-btn"[\s\S]*?class="[^"]*\bmin-h-\[44px\][^"]*\bmin-w-\[44px\]/,
    'OnboardingWizardModal.js must enforce min-h-[44px] min-w-[44px] on #onboarding-skip-btn'
  );

  const portalSrc = read('src/views/ParentPortalView.js');
  for (const id of ['quick-setup-pin-btn', 'quick-setup-add-kid-btn', 'quick-setup-routines-btn']) {
    assert.match(
      portalSrc,
      new RegExp(`id="${id}"[^>]*class="[^"]*\\bmin-h-\\[44px\\][^"]*\\bmin-w-\\[44px\\]`),
      `ParentPortalView.js must enforce min-h-[44px] min-w-[44px] on #${id}`
    );
  }
  console.log('  OK static source checks passed across all 4 onboarding components');
}

// ---------------------------------------------------------------------------
// 2. Live Playwright 390x844 bounding-box audit across all 6 onboarding surfaces
// ---------------------------------------------------------------------------
async function startViteServer(rootDir) {
  const freePort = await new Promise((resolve) => {
    const probe = http.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

  const viteBin = path.join(rootDir, 'node_modules', '.bin', 'vite');
  const proc = spawn(viteBin, ['--host', '127.0.0.1', '--port', String(freePort), '--strictPort', '--bypass-lock'], {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, BROWSER: 'none', VITE_BASE_PATH: '/', GITHUB_ACTIONS: '' }
  });

  let recentOutput = '';
  const appendOutput = (chunk) => {
    recentOutput = (recentOutput + String(chunk)).slice(-2000);
  };
  proc.stdout?.on('data', appendOutput);
  proc.stderr?.on('data', appendOutput);

  const baseUrl = `http://127.0.0.1:${freePort}`;
  const deadline = Date.now() + 60_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(`Vite dev server exited early (code ${proc.exitCode}):\n${recentOutput}`);
    }
    try {
      const res = await fetch(baseUrl);
      if (res.ok) {
        ready = true;
        break;
      }
    } catch {
      // keep polling until Vite starts
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  if (!ready) {
    proc.kill('SIGTERM');
    throw new Error(`Vite dev server did not become ready at ${baseUrl}:\n${recentOutput}`);
  }

  return {
    baseUrl,
    close: async () => {
      proc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 200));
    }
  };
}

async function createMobilePage(browser, baseUrl, seededState) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const origin = new URL(baseUrl).origin;

  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith(origin)) {
      if (url.startsWith(origin) && /\/api\//.test(new URL(url).pathname)) {
        return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
      }
      return route.continue();
    }
    return route.abort();
  });

  if (seededState) {
    const seededJson = JSON.stringify(seededState);
    await page.addInitScript(([key, json]) => {
      localStorage.setItem(key, json);
    }, [STORAGE_KEY, seededJson]);
  }
  await page.addInitScript(() => {
    try {
      if (window.speechSynthesis) window.speechSynthesis.speak = () => {};
    } catch {
      // ignore read-only speechSynthesis
    }
  });

  return { context, page };
}

async function assertButtonsAtLeast44(page, containerSelector, label, extraSelectors = []) {
  const result = await page.evaluate(({ containerSel, extras }) => {
    const root = containerSel ? document.querySelector(containerSel) : document.body;
    if (!root) return { missingRoot: true, checked: 0, failures: [] };
    const buttons = Array.from(root.querySelectorAll('button'));
    const failures = [];
    let checked = 0;

    for (const btn of buttons) {
      const style = window.getComputedStyle(btn);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
      if (btn.closest('[hidden], [aria-hidden="true"]')) continue;
      const r = btn.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      checked += 1;
      if (r.width < 43.5 || r.height < 43.5) {
        failures.push({
          id: btn.id || '',
          classes: String(btn.className || '').split(/\s+/).slice(0, 3).join('.'),
          text: (btn.getAttribute('aria-label') || btn.innerText || btn.textContent || '').trim().slice(0, 40),
          width: Number(r.width.toFixed(1)),
          height: Number(r.height.toFixed(1))
        });
      }
    }

    const extraResults = [];
    for (const sel of extras) {
      const el = root.querySelector(sel);
      if (!el) {
        extraResults.push({ sel, missing: true });
      } else {
        const r = el.getBoundingClientRect();
        extraResults.push({
          sel,
          missing: false,
          width: Number(r.width.toFixed(1)),
          height: Number(r.height.toFixed(1))
        });
      }
    }

    return { missingRoot: false, checked, failures, extraResults };
  }, { containerSel: containerSelector, extras: extraSelectors });

  assert.equal(result.missingRoot, false, `${label}: container ${containerSelector} not found`);
  assert.ok(result.checked > 0, `${label}: expected visible buttons inside ${containerSelector}`);
  assert.deepEqual(
    result.failures,
    [],
    `${label}: buttons below 44x44px: ${JSON.stringify(result.failures)}`
  );
  for (const extra of result.extraResults) {
    assert.equal(extra.missing, false, `${label}: expected element ${extra.sel} to be present`);
    assert.ok(
      extra.height >= MIN_TOUCH - EPS,
      `${label}: ${extra.sel} height ${extra.height}px < ${MIN_TOUCH}px`
    );
  }
  console.log(`  OK ${label}: ${result.checked} visible buttons all >= 44x44px`);
}

async function assertReadingPillsNoOverflow(page, label) {
  const info = await page.evaluate(() => {
    const group = document.querySelector('[role="group"][aria-label="Reading level"]');
    if (!group) return { missing: true };
    const gr = group.getBoundingClientRect();
    const card = group.parentElement;
    const cr = card ? card.getBoundingClientRect() : gr;
    const pills = Array.from(group.querySelectorAll('.hp-reading-btn')).map((btn) => {
      const r = btn.getBoundingClientRect();
      return {
        text: btn.textContent.trim(),
        left: Number(r.left.toFixed(1)),
        right: Number(r.right.toFixed(1)),
        width: Number(r.width.toFixed(1)),
        height: Number(r.height.toFixed(1))
      };
    });
    return {
      missing: false,
      viewportWidth: window.innerWidth,
      groupScrollWidth: group.scrollWidth,
      groupClientWidth: group.clientWidth,
      groupRight: Number(gr.right.toFixed(1)),
      cardRight: Number(cr.right.toFixed(1)),
      pills
    };
  });

  assert.equal(info.missing, false, `${label}: reading level group missing`);
  assert.equal(info.pills.length, 3, `${label}: expected 3 reading level pills`);
  assert.ok(
    info.groupScrollWidth <= info.groupClientWidth + 1,
    `${label}: reading level group overflows horizontally (${info.groupScrollWidth} > ${info.groupClientWidth})`
  );
  assert.ok(
    info.groupRight <= info.viewportWidth + 1,
    `${label}: reading level group exceeds 390px viewport (${info.groupRight} > ${info.viewportWidth})`
  );
  assert.ok(
    info.groupRight <= info.cardRight + 1,
    `${label}: reading level group exceeds parent card (${info.groupRight} > ${info.cardRight})`
  );
  for (const pill of info.pills) {
    assert.ok(pill.width >= MIN_TOUCH - EPS && pill.height >= MIN_TOUCH - EPS, `${label}: reading pill ${pill.text} below 44x44px (${pill.width}x${pill.height})`);
  }
}

function makeHero(overrides = {}) {
  return {
    id: 'hero_1',
    name: 'Sky',
    role: 'Brave Adventurer',
    avatar: '',
    level: 1,
    xp: 0,
    xpNext: 100,
    points: 0,
    coins: 0,
    tokens: 0,
    sparks: 0,
    evolutionSparks: 0,
    petSparkMap: {},
    activePetId: '1',
    unlockedPetIds: ['1'],
    hasChosenStarterPet: true,
    hasCompletedOnboarding: true,
    onboardingProfileConfigured: true,
    onboardingTierConfigured: true,
    streak: 0,
    completionRate: 0,
    age: 6,
    gradeLevel: '1',
    gameDifficulty: 'medium',
    readingLevel: 'early_reader',
    interests: ['Dinosaurs'],
    inventory: [],
    ...overrides
  };
}

const chromePath = findChromeExecutable();
const screenshotsArg = process.argv.find((arg) => arg.startsWith('--screenshots-dir='));
const screenshotsDir = screenshotsArg ? screenshotsArg.slice('--screenshots-dir='.length) : null;

if (chromePath) {
  console.log(`  Running live Playwright 390x844 onboarding audit with ${chromePath}...`);
  const server = await startViteServer(ROOT);
  const browser = await chromium.launch({
    headless: true,
    executablePath: chromePath,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', ...OFFLINE_BROWSER_ARGS]
  });

  try {
    // -----------------------------------------------------------------------
    // Surface 1 & 2: Household Setup Step 1 & Step 2 (LandingAuthModal)
    // -----------------------------------------------------------------------
    {
      const { context, page } = await createMobilePage(browser, server.baseUrl, null);
      await page.goto(`${server.baseUrl}/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#landing-auth-modal-root', { timeout: 15_000 });
      await page.evaluate(async () => {
        const { firebaseAuth } = await import('/src/services/firebaseAuthService.js');
        firebaseAuth.simulateLocalParentAuth('Alex Parent');
      });
      await page.waitForSelector('#choice-create-new-btn', { timeout: 15_000 });
      await page.click('#choice-create-new-btn');
      await page.waitForSelector('#btn-add-setup-child', { timeout: 15_000 });
      await page.waitForTimeout(300);

      // Add a sibling so .landing-remove-child-btn renders
      await page.click('#btn-add-setup-child');
      await page.waitForSelector('.landing-remove-child-btn', { timeout: 10_000 });
      await page.waitForTimeout(200);

      await assertButtonsAtLeast44(page, '#landing-auth-modal-root', 'Surface 1: Household Setup Step 1 (with sibling removal)');
      if (screenshotsDir) {
        await page.screenshot({ path: path.join(screenshotsDir, 'onboarding-setup-step1-mobile.png'), fullPage: false });
      }

      // Advance to Step 2 (HeroPersonalizationPanel)
      await page.fill('#input-family-name', 'The Sky Family');
      await page.fill('#input-child-name', 'Sky');
      await page.click('#btn-create-step1-next');
      await page.waitForSelector('#landing-create-panel', { timeout: 10_000 });
      await page.waitForTimeout(250);

      await assertReadingPillsNoOverflow(page, 'Surface 2: Household Setup Step 2');
      await assertButtonsAtLeast44(page, '#landing-auth-modal-root', 'Surface 2: Household Setup Step 2 (base)');

      // Open custom interest input & submit
      await page.click('#landing-create-add-interest-toggle');
      await page.waitForSelector('#landing-create-custom-interest-submit', { timeout: 10_000 });
      await page.waitForTimeout(150);
      await assertButtonsAtLeast44(
        page,
        '#landing-auth-modal-root',
        'Surface 2: Household Setup Step 2 (custom interest open)',
        ['#landing-create-custom-interest-input']
      );

      // Add a custom interest to verify .hp-remove-interest-chip
      await page.fill('#landing-create-custom-interest-input', 'Trains');
      await page.click('#landing-create-custom-interest-submit');
      await page.waitForSelector('.hp-remove-interest-chip', { timeout: 10_000 });
      await page.waitForTimeout(150);
      await assertButtonsAtLeast44(page, '#landing-auth-modal-root', 'Surface 2: Household Setup Step 2 (with custom remove chip)');

      if (screenshotsDir) {
        await page.screenshot({ path: path.join(screenshotsDir, 'onboarding-setup-step2-mobile.png'), fullPage: false });
      }

      await context.close();
    }

    // -----------------------------------------------------------------------
    // Surface 3: Family Handoff (LandingAuthModal)
    // -----------------------------------------------------------------------
    {
      const hero = makeHero();
      const seeded = {
        isAuthenticated: true,
        isAuthReady: true,
        isHouseholdConfigured: true,
        pendingHouseholdHandoff: true,
        householdSetupStep: 'handoff',
        household: {
          isInitialized: true,
          name: 'The Sky Family',
          syncCode: 'HERO-8K4M9P2X',
          setupStep: 'handoff',
          parentUser: { uid: 'parent_test_1', email: 'parent@example.com', displayName: 'Alex', isAnonymous: false }
        },
        heroes: [hero],
        selectedHero: hero
      };
      const { context, page } = await createMobilePage(browser, server.baseUrl, seeded);
      await page.goto(`${server.baseUrl}/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#handoff-skip-btn', { timeout: 15_000 });
      await page.waitForTimeout(300);

      // Verify #handoff-skip-btn does not overlap Rex avatar header
      const overlapCheck = await page.evaluate(() => {
        const skip = document.getElementById('handoff-skip-btn');
        const header = document.querySelector('[data-purpose="handoff-header"]');
        if (!skip || !header) return { missing: true };
        const sr = skip.getBoundingClientRect();
        const hr = header.getBoundingClientRect();
        return {
          missing: false,
          skipBottom: Number(sr.bottom.toFixed(1)),
          headerTop: Number(hr.top.toFixed(1)),
          overlaps: sr.bottom > hr.top + 0.5
        };
      });
      assert.equal(overlapCheck.missing, false, 'Surface 3: #handoff-skip-btn or handoff-header missing');
      assert.equal(
        overlapCheck.overlaps,
        false,
        `Surface 3: #handoff-skip-btn (bottom=${overlapCheck.skipBottom}) overlaps Rex header (top=${overlapCheck.headerTop})`
      );

      await assertButtonsAtLeast44(page, '#landing-auth-modal-root', 'Surface 3: Family Handoff (base)');

      // Open quick-add sibling form
      await page.click('#handoff-add-child-chip-btn');
      await page.waitForSelector('#handoff-quick-add-form', { timeout: 10_000 });
      await page.waitForTimeout(150);
      await assertButtonsAtLeast44(
        page,
        '#landing-auth-modal-root',
        'Surface 3: Family Handoff (quick-add open)',
        ['#handoff-quick-add-name']
      );

      if (screenshotsDir) {
        await page.screenshot({ path: path.join(screenshotsDir, 'onboarding-handoff-mobile.png'), fullPage: false });
      }

      await context.close();
    }

    // -----------------------------------------------------------------------
    // Surface 4: Deferred-sibling Onboarding Step 2 (OnboardingWizardModal)
    // -----------------------------------------------------------------------
    {
      const deferredHero = makeHero({
        id: 'hero_deferred',
        name: 'Leo',
        hasChosenStarterPet: false,
        hasCompletedOnboarding: false,
        onboardingProfileConfigured: true,
        onboardingTierConfigured: false
      });
      const seeded = {
        isAuthenticated: true,
        isAuthReady: true,
        isHouseholdConfigured: true,
        householdSetupStep: 'ready',
        household: {
          isInitialized: true,
          name: 'The Sky Family',
          syncCode: 'HERO-8K4M9P2X',
          setupStep: 'done'
        },
        activeView: 'dashboard',
        heroes: [deferredHero],
        selectedHero: deferredHero
      };
      const { context, page } = await createMobilePage(browser, server.baseUrl, seeded);
      await page.goto(`${server.baseUrl}/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#onboarding-skip-btn', { timeout: 15_000 });
      await page.waitForTimeout(300);

      await assertReadingPillsNoOverflow(page, 'Surface 4: Deferred-sibling Onboarding Step 2');
      await assertButtonsAtLeast44(page, '[role="dialog"][aria-labelledby="onboarding-modal-headline"]', 'Surface 4: Deferred-sibling Onboarding Step 2');

      if (screenshotsDir) {
        await page.screenshot({ path: path.join(screenshotsDir, 'onboarding-wizard-step2-mobile.png'), fullPage: false });
      }

      await context.close();
    }

    // -----------------------------------------------------------------------
    // Surface 5 & 6: Parent Portal Quick Family Setup & Add Kid Modal
    // -----------------------------------------------------------------------
    {
      const hero = makeHero();
      const seeded = {
        isAuthenticated: true,
        isAuthReady: true,
        isHouseholdConfigured: true,
        householdSetupStep: 'ready',
        household: {
          isInitialized: true,
          name: 'The Sky Family',
          syncCode: 'HERO-8K4M9P2X',
          setupStep: 'done'
        },
        activeView: 'dashboard',
        parentSettings: {
          voicePromptsEnabled: false,
          parentPin: '1234',
          pinConfigured: false
        },
        pendingApprovals: [],
        heroes: [hero],
        selectedHero: hero
      };
      const { context, page } = await createMobilePage(browser, server.baseUrl, seeded);
      await page.goto(`${server.baseUrl}/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#header-lock-btn', { timeout: 15_000 });
      await page.click('#header-lock-btn');

      await page.waitForSelector('#parent-pin-setup-input, #parent-pin-input, #quick-family-setup-card', { timeout: 10_000 });
      if (await page.locator('#parent-pin-setup-input').isVisible().catch(() => false)) {
        await page.fill('#parent-pin-setup-input', '5921');
        await page.fill('#parent-pin-confirm-input', '5921');
        await page.click('#parent-pin-setup-submit');
      } else if (await page.locator('#parent-pin-input').isVisible().catch(() => false)) {
        await page.fill('#parent-pin-input', '1234');
        await page.click('#parent-pin-submit');
      }

      await page.waitForSelector('#quick-family-setup-card', { timeout: 15_000 });
      await page.waitForTimeout(300);

      await assertButtonsAtLeast44(page, '#quick-family-setup-card', 'Surface 5: Parent Portal Quick Family Setup');
      if (screenshotsDir) {
        await page.screenshot({ path: path.join(screenshotsDir, 'onboarding-quick-setup-mobile.png'), fullPage: false });
      }

      // Surface 6: Click + Add New Kid to inspect HeroPersonalizationPanel inside Parent Portal
      await page.click('#quick-setup-add-kid-btn');
      await page.waitForSelector('#add-kid-panel', { timeout: 10_000 });
      await page.waitForTimeout(250);

      await assertReadingPillsNoOverflow(page, 'Surface 6: Parent Portal Add Kid Modal');
      await assertButtonsAtLeast44(page, '#add-kid-panel', 'Surface 6: Parent Portal Add Kid Panel');
      if (screenshotsDir) {
        await page.screenshot({ path: path.join(screenshotsDir, 'onboarding-add-kid-mobile.png'), fullPage: false });
      }

      await context.close();
    }
  } finally {
    await browser.close();
    await server.close();
  }
} else if (process.env.REQUIRE_BROWSER === '1') {
  assert.fail('REQUIRE_BROWSER=1 set, but no Chromium/Chrome binary was found');
} else {
  console.log('  SKIP live Playwright onboarding audit (no Chromium/Chrome binary installed in this environment)');
}

console.log('\nAll onboarding touch target checks passed.');
