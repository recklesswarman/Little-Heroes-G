/**
 * Automated WCAG 2.2 SC 2.5.8 Target Size (Minimum) check using Playwright.
 *
 * Measures bounding boxes of all visible <button>, <a>, and <select> elements
 * across key routes at mobile (390x844) and desktop (1280x800) viewports.
 * Fails when any non-inline control measures under 24x24 CSS pixels AND its
 * 24px spacing circle intersects another target or undersized target's circle.
 *
 * Usage:
 *   node scripts/verify_touch_targets.mjs [--screenshots-dir=/tmp]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { resolveDistFile } from './distPath.js';

const STORAGE_KEY = 'little_heroes_adventure_master_v10';
const DEFAULT_VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 800 }
];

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

/**
 * Pure WCAG 2.2 SC 2.5.8 evaluator.
 * @param {Array<{id?: string, selector: string, tag: string, text?: string, left: number, top: number, right: number, bottom: number, width: number, height: number, isInline?: boolean}>} targets
 * @param {{ minSize?: number, spacingDiameter?: number }} [options]
 */
export function evaluateTargetSizes(targets, options = {}) {
  const minSize = options.minSize ?? 24;
  const radius = (options.spacingDiameter ?? 24) / 2;
  const eps = 0.1;
  const violations = [];

  for (let i = 0; i < targets.length; i += 1) {
    const t = targets[i];
    if (t.isInline) continue;
    if (t.width >= minSize - eps && t.height >= minSize - eps) continue;

    const cx = t.left + t.width / 2;
    const cy = t.top + t.height / 2;
    const conflicts = [];

    for (let j = 0; j < targets.length; j += 1) {
      if (i === j) continue;
      const other = targets[j];
      const dx = Math.max(other.left - cx, 0, cx - other.right);
      const dy = Math.max(other.top - cy, 0, cy - other.bottom);
      const distToBox = Math.hypot(dx, dy);

      if (distToBox < radius - eps) {
        conflicts.push({
          otherSelector: other.selector,
          reason: `24px spacing circle intersects target box (edge distance ${distToBox.toFixed(1)}px < ${radius}px)`
        });
        continue;
      }

      const otherUndersized = !other.isInline && (other.width < minSize - eps || other.height < minSize - eps);
      if (otherUndersized) {
        const ocx = other.left + other.width / 2;
        const ocy = other.top + other.height / 2;
        const centerDist = Math.hypot(cx - ocx, cy - ocy);
        if (centerDist < radius * 2 - eps) {
          conflicts.push({
            otherSelector: other.selector,
            reason: `24px spacing circles overlap (center distance ${centerDist.toFixed(1)}px < ${radius * 2}px)`
          });
        }
      }
    }

    if (conflicts.length > 0) {
      violations.push({
        selector: t.selector,
        tag: t.tag,
        text: t.text || '',
        width: Number(t.width.toFixed(1)),
        height: Number(t.height.toFixed(1)),
        conflicts
      });
    }
  }

  return violations;
}

export function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  try {
    const pwPath = chromium.executablePath();
    if (pwPath && fs.existsSync(pwPath)) {
      return pwPath;
    }
  } catch {
    // Playwright bundled browser not installed
  }

  return null;
}

function buildSeededState() {
  const hero = {
    id: 'hero_1',
    name: 'Sky',
    role: 'Brave Adventurer',
    avatar: '',
    level: 4,
    xp: 80,
    xpNext: 150,
    points: 200,
    coins: 120,
    tokens: 120,
    sparks: 25,
    evolutionSparks: 25,
    petSparkMap: {},
    activePetId: '1',
    unlockedPetIds: ['1'],
    hasChosenStarterPet: true,
    streak: 5,
    completionRate: 92,
    age: 7,
    gradeLevel: '2',
    gameDifficulty: 'medium',
    interests: ['Dinosaurs', 'Space Rockets', 'Ocean'],
    inventory: ['laser_toothbrush', 'cowl_hero'],
    equippedWeapon: 'laser_toothbrush'
  };

  return {
    isAuthenticated: true,
    isAuthReady: true,
    isHouseholdConfigured: true,
    householdSetupStep: 'ready',
    household: {
      isInitialized: true,
      name: 'Hero Family',
      syncCode: 'TARGET1',
      setupStep: 'done'
    },
    activeView: 'dashboard',
    previousView: 'dashboard',
    parentSettings: {
      voicePromptsEnabled: false,
      parentPin: '1234'
    },
    bedtimeStoryLibrary: [
      {
        id: 'story_audit_1',
        heroId: 'hero_1',
        heroName: 'Sky',
        petId: '1',
        title: 'Starlight Cloud Express',
        realmId: 'cloud_kingdom',
        realmName: 'Cloud Kingdom',
        realmEmoji: '☁️',
        savedAt: '2026-12-20T20:00:00.000Z',
        acts: [
          {
            title: 'Chapter 1: The Silver Whistle',
            text: 'Sky and Rex boarded the gentle starlight train above the sleepy clouds.'
          },
          {
            title: 'Chapter 2: Moonbeam Harbor',
            text: 'The lantern stars twinkled softly as everyone drifted off to sleep.'
          }
        ]
      }
    ],
    heroes: [hero],
    selectedHero: { ...hero }
  };
}

export function detectDistBasePath(indexHtml) {
  const match = String(indexHtml || '').match(/(?:src|href)="(\/[^"/?#]+)\/assets\//);
  return match ? match[1] : '';
}

async function startLocalServer(rootDir) {
  const distDir = path.join(rootDir, 'dist');
  const distIndex = path.join(distDir, 'index.html');

  if (fs.existsSync(distIndex)) {
    const indexHtml = fs.readFileSync(distIndex, 'utf8');
    const basePath = detectDistBasePath(indexHtml);

    const server = http.createServer((req, res) => {
      const rawUrl = String(req.url || '/');
      const [rawPath, query = ''] = rawUrl.split('?');
      let normalizedPath = rawPath || '/';
      if (basePath && (normalizedPath === basePath || normalizedPath.startsWith(`${basePath}/`))) {
        normalizedPath = normalizedPath.slice(basePath.length) || '/';
      }
      const strippedUrl = query ? `${normalizedPath}?${query}` : normalizedPath;
      const filePath = resolveDistFile(distDir, strippedUrl);
      if (!filePath) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }

      fs.readFile(filePath, (err, data) => {
        if (err) {
          fs.readFile(distIndex, (err2, html) => {
            if (err2) {
              res.writeHead(404);
              res.end('Not found');
              return;
            }
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(html);
          });
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        res.end(data);
      });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    return {
      baseUrl: `http://127.0.0.1:${port}${basePath}`,
      close: () => new Promise((resolve) => server.close(resolve))
    };
  }

  // Fallback: start Vite dev server on a free port when dist/ is not built
  const freePort = await new Promise((resolve) => {
    const probe = http.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

  const viteBin = path.join(rootDir, 'node_modules', '.bin', 'vite');
  const proc = spawn(viteBin, ['--host', '127.0.0.1', '--port', String(freePort), '--strictPort'], {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, BROWSER: 'none', VITE_BASE_PATH: '/' }
  });

  const baseUrl = `http://127.0.0.1:${freePort}`;
  const deadline = Date.now() + 25_000;
  let ready = false;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(baseUrl);
      if (res.ok) {
        ready = true;
        break;
      }
    } catch {
      // keep polling until server starts
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  if (!ready) {
    proc.kill('SIGTERM');
    throw new Error(`Vite dev server did not become ready at ${baseUrl}`);
  }

  return {
    baseUrl,
    close: async () => {
      proc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 200));
    }
  };
}

async function collectVisibleTargets(page) {
  return page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('button, a[href], select'));
    const results = [];

    for (const el of els) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
        continue;
      }
      if (el.closest('[hidden], [aria-hidden="true"]')) {
        continue;
      }
      if (el.classList.contains('sr-only') && document.activeElement !== el) {
        continue;
      }

      const rawRect = el.getBoundingClientRect();
      if (rawRect.width <= 0 || rawRect.height <= 0) continue;
      if (rawRect.width <= 1 && rawRect.height <= 1 && style.overflow === 'hidden') continue;

      const cardHost = el.classList.contains('stretched-action') ? el.closest('.interactive-card') : null;
      const rect = cardHost ? cardHost.getBoundingClientRect() : rawRect;

      // Skip off-screen elements inside collapsed/clipped ancestors
      let clippedOut = false;
      let parent = el.parentElement;
      while (parent && parent !== document.body) {
        const ps = window.getComputedStyle(parent);
        if (ps.overflow === 'hidden' || ps.overflowX === 'hidden' || ps.overflowY === 'hidden') {
          const pr = parent.getBoundingClientRect();
          if (pr.width === 0 || pr.height === 0) {
            clippedOut = true;
            break;
          }
          if (rect.right <= pr.left || rect.left >= pr.right || rect.bottom <= pr.top || rect.top >= pr.bottom) {
            clippedOut = true;
            break;
          }
        }
        parent = parent.parentElement;
      }
      if (clippedOut) continue;

      const isInline = el.tagName === 'A' && style.display === 'inline' && Boolean(el.closest('p, li, dd, blockquote'));
      const idPart = el.id ? `#${el.id}` : '';
      const clsPart = typeof el.className === 'string' && el.className.trim()
        ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}`
        : '';
      const selector = `${el.tagName.toLowerCase()}${idPart || clsPart}`;

      results.push({
        selector,
        id: el.id || '',
        tag: el.tagName.toLowerCase(),
        text: (el.getAttribute('aria-label') || el.innerText || el.textContent || '').trim().slice(0, 40),
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
        isInline
      });
    }

    return results;
  });
}

async function openRoute(page, baseUrl, routePath, readySelector) {
  await page.goto(`${baseUrl}${routePath}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector(readySelector || '#app *', { timeout: 15_000 });
  await page.waitForTimeout(450);
}

async function auditScreen(page, label, allFailures) {
  const targets = await collectVisibleTargets(page);
  const violations = evaluateTargetSizes(targets);
  if (violations.length > 0) {
    allFailures.push({ label, violations });
  }
  return { count: targets.length, violations };
}

export async function runPlaywrightTargetSizeAudit(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const viewports = options.viewports || DEFAULT_VIEWPORTS;
  const screenshotsDir = options.screenshotsDir || null;
  const executablePath = findChromeExecutable();

  if (!executablePath) {
    throw new Error('No Chromium/Google Chrome binary found. Set CHROME_PATH or install Playwright Chromium.');
  }

  const server = await startLocalServer(rootDir);
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
  });

  const allFailures = [];
  const customFailures = [];
  const summary = [];

  try {
    for (const vp of viewports) {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page = await context.newPage();

      // Block external network calls for offline determinism
      const origin = new URL(server.baseUrl).origin;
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

      const seededJson = JSON.stringify(buildSeededState());
      await page.addInitScript(([key, stateJson]) => {
        if (!localStorage.getItem(key)) {
          localStorage.setItem(key, stateJson);
        }
        try {
          if (window.speechSynthesis) window.speechSynthesis.speak = () => {};
        } catch {
          // ignore read-only speechSynthesis
        }
        // Stub YouTube IFrame API so Battle PiP overlay stays mounted offline during target-size audits
        if (!window.YT) {
          window.YT = {
            PlayerState: { PLAYING: 1, PAUSED: 2, ENDED: 0 },
            Player: function MockYTPlayer(_el, opts) {
              this.playVideo = () => {};
              this.pauseVideo = () => {};
              this.stopVideo = () => {};
              this.destroy = () => {};
              this.mute = () => {};
              this.unMute = () => {};
              this.setVolume = () => {};
              this.getPlayerState = () => 1;
              if (opts && opts.events && typeof opts.events.onReady === 'function') {
                setTimeout(() => opts.events.onReady({ target: this }), 0);
              }
            }
          };
        }
      }, [STORAGE_KEY, seededJson]);

      // 1. Dashboard (/)
      await openRoute(page, server.baseUrl, '/', 'nav[aria-label="Primary navigation"]');
      const dashRes = await auditScreen(page, `${vp.name}: /`, allFailures);
      summary.push({ label: `${vp.name}: /`, ...dashRes });

      // 2. Hero Shop (/shop) — audit default Real-Life Rewards mode, then switch to Digital Gear mode for #shop-sort-select & pill bar checks
      await openRoute(page, server.baseUrl, '/shop', '#shop-mode-switcher');
      const shopRealLifeRes = await auditScreen(page, `${vp.name}: /shop (Real-Life)`, allFailures);
      summary.push({ label: `${vp.name}: /shop (Real-Life)`, ...shopRealLifeRes });

      await page.click('#shop-mode-tab-digital');
      await page.waitForSelector('#shop-sort-select', { timeout: 15_000 });
      await page.waitForTimeout(300);
      const shopRes = await auditScreen(page, `${vp.name}: /shop (Digital)`, allFailures);
      summary.push({ label: `${vp.name}: /shop (Digital)`, ...shopRes });

      const shopCheck = await page.evaluate(() => {
        const select = document.getElementById('shop-sort-select');
        const pillBar = document.getElementById('shop-category-pill-bar');
        if (!select || !pillBar) return { missing: true };
        const sr = select.getBoundingClientRect();
        const pr = pillBar.getBoundingClientRect();
        const intersects = !(sr.right <= pr.left || sr.left >= pr.right || sr.bottom <= pr.top || sr.top >= pr.bottom);
        return {
          missing: false,
          selectHeight: sr.height,
          selectWidth: sr.width,
          intersectsPillBar: intersects
        };
      });

      if (shopCheck.missing) {
        customFailures.push(`${vp.name}: /shop missing #shop-sort-select or #shop-category-pill-bar`);
      } else {
        if (shopCheck.selectHeight < 43.5) {
          customFailures.push(`${vp.name}: #shop-sort-select height ${shopCheck.selectHeight.toFixed(1)}px < 44px`);
        }
        if (shopCheck.intersectsPillBar) {
          customFailures.push(`${vp.name}: #shop-sort-select intersects #shop-category-pill-bar`);
        }
      }

      if (screenshotsDir) {
        await page.screenshot({ path: path.join(screenshotsDir, `touch-targets-shop-${vp.name}.png`), fullPage: false });
      }

      // Open first shop item detail modal to verify #shop-replay-voice-btn
      const openedModal = await page.evaluate(() => {
        const btn = document.querySelector('.gear-card-primary-btn, .shop-inspect-item-btn');
        if (!btn) return false;
        btn.click();
        return true;
      });
      if (openedModal) {
        await page.waitForTimeout(300);
        const modalRes = await auditScreen(page, `${vp.name}: /shop (item modal)`, allFailures);
        summary.push({ label: `${vp.name}: /shop (item modal)`, ...modalRes });
        await page.keyboard.press('Escape');
        await page.waitForTimeout(150);
      }

      // 3. Hero Profile (/profile)
      await openRoute(page, server.baseUrl, '/profile', '#profile-design-hero-btn');
      const profileRes = await auditScreen(page, `${vp.name}: /profile`, allFailures);
      summary.push({ label: `${vp.name}: /profile`, ...profileRes });
      if (screenshotsDir && vp.name === 'desktop') {
        await page.screenshot({ path: path.join(screenshotsDir, `touch-targets-profile-${vp.name}.png`), fullPage: false });
      }

      // 4. Bedtime Sanctuary (/bedtime) & Saved Story Reader
      await openRoute(page, server.baseUrl, '/bedtime', '#app *');
      const bedtimeRes = await auditScreen(page, `${vp.name}: /bedtime`, allFailures);
      summary.push({ label: `${vp.name}: /bedtime`, ...bedtimeRes });

      const bedtimeSavedTab = page.locator('#bedtime-tab-saved');
      if (await bedtimeSavedTab.isVisible().catch(() => false)) {
        await bedtimeSavedTab.click();
        await page.waitForSelector('[data-open-saved-story]', { timeout: 10_000 }).catch(() => null);
        const openStoryBtn = page.locator('[data-open-saved-story]').first();
        if (await openStoryBtn.isVisible().catch(() => false)) {
          await openStoryBtn.click();
          await page.waitForSelector('#close-reading-saved-btn', { timeout: 10_000 });
          await page.waitForTimeout(300);
          const readerRes = await auditScreen(page, `${vp.name}: /bedtime (saved reader)`, allFailures);
          summary.push({ label: `${vp.name}: /bedtime (saved reader)`, ...readerRes });

          const bedtimeBtnCheck = await page.evaluate(() => {
            const closeBtn = document.getElementById('close-reading-saved-btn');
            const mapBtn = document.getElementById('footer-goto-map-btn');
            const cr = closeBtn ? closeBtn.getBoundingClientRect() : null;
            const mr = mapBtn ? mapBtn.getBoundingClientRect() : null;
            return {
              close: cr ? { w: cr.width, h: cr.height } : null,
              map: mr ? { w: mr.width, h: mr.height } : null
            };
          });
          if (!bedtimeBtnCheck.close || bedtimeBtnCheck.close.w < 23.5 || bedtimeBtnCheck.close.h < 23.5) {
            customFailures.push(`${vp.name}: #close-reading-saved-btn below 24x24px (${JSON.stringify(bedtimeBtnCheck.close)})`);
          }
          if (!bedtimeBtnCheck.map || bedtimeBtnCheck.map.w < 23.5 || bedtimeBtnCheck.map.h < 23.5) {
            customFailures.push(`${vp.name}: #footer-goto-map-btn below 24x24px (${JSON.stringify(bedtimeBtnCheck.map)})`);
          }
          if (screenshotsDir && vp.name === 'mobile') {
            await page.screenshot({ path: path.join(screenshotsDir, `touch-targets-bedtime-reader-${vp.name}.png`), fullPage: false });
          }
        }
      }

      // 4b. Dance Party Arcade (/arcade) — Move tab & Parent tip close button
      await openRoute(page, server.baseUrl, '/arcade', '#arcade-tab-move');
      const moveTab = page.locator('#arcade-tab-move');
      if (await moveTab.isVisible().catch(() => false)) {
        await moveTab.click();
        await page.waitForSelector('[data-parent-tip-toggle]', { timeout: 10_000 }).catch(() => null);
        const tipToggle = page.locator('[data-parent-tip-toggle]').first();
        if (await tipToggle.isVisible().catch(() => false)) {
          await tipToggle.click();
          await page.waitForSelector('[data-parent-tip-close]', { timeout: 10_000 });
          await page.waitForTimeout(250);
          const danceTipRes = await auditScreen(page, `${vp.name}: /arcade (parent tip)`, allFailures);
          summary.push({ label: `${vp.name}: /arcade (parent tip)`, ...danceTipRes });

          const tipCloseRect = await page.evaluate(() => {
            const btn = document.querySelector('[data-parent-tip-close]');
            if (!btn) return null;
            const r = btn.getBoundingClientRect();
            return { w: r.width, h: r.height };
          });
          if (!tipCloseRect || tipCloseRect.w < 23.5 || tipCloseRect.h < 23.5) {
            customFailures.push(`${vp.name}: [data-parent-tip-close] below 24x24px (${JSON.stringify(tipCloseRect)})`);
          }
          if (screenshotsDir && vp.name === 'mobile') {
            await page.screenshot({ path: path.join(screenshotsDir, `touch-targets-dance-tip-${vp.name}.png`), fullPage: false });
          }
        }
      }

      // 5. Hero HQ (/hero-hq)
      await openRoute(page, server.baseUrl, '/hero-hq', '#hq-stage-wrapper');
      const hqRes = await auditScreen(page, `${vp.name}: /hero-hq`, allFailures);
      summary.push({ label: `${vp.name}: /hero-hq`, ...hqRes });

      // 6. Parent Portal (/parent-portal) — unlock via PIN setup or default PIN 1234
      const lockBtn = page.locator('#header-lock-btn');
      if (await lockBtn.isVisible().catch(() => false)) {
        await lockBtn.click();
        await page.waitForSelector('#parent-pin-input, #parent-pin-setup-input, #parent-pin-use-default-btn, #admin-tab-bar', { timeout: 10_000 }).catch(() => null);
        const useDefaultBtn = page.locator('#parent-pin-use-default-btn');
        const pinSetupInput = page.locator('#parent-pin-setup-input');
        const pinInput = page.locator('#parent-pin-input');

        if (await useDefaultBtn.isVisible().catch(() => false)) {
          await useDefaultBtn.click();
          await page.waitForSelector('#admin-tab-bar', { timeout: 15_000 });
        } else if (await pinSetupInput.isVisible().catch(() => false)) {
          await pinSetupInput.fill('2468');
          await page.fill('#parent-pin-confirm-input', '2468');
          await page.click('#parent-pin-setup-submit');
          await page.waitForSelector('#admin-tab-bar', { timeout: 15_000 });
        } else if (await pinInput.isVisible().catch(() => false)) {
          await pinInput.fill('1234');
          await page.click('#parent-pin-submit');
          await page.waitForSelector('#admin-tab-bar', { timeout: 15_000 });
        }

        if (await page.locator('#admin-tab-bar').isVisible().catch(() => false)) {
          await page.waitForTimeout(350);

          const ppRes = await auditScreen(page, `${vp.name}: /parent-portal`, allFailures);
          summary.push({ label: `${vp.name}: /parent-portal`, ...ppRes });

          // Open "Family & Chores" domain to access Kids (SettingsTabPanel reading font) and Tasks tab
          const familyDomainBtn = page.locator('#admin-domain-family, button[data-admin-domain="family"], button[data-admin-group="chores"]').first();
          if (await familyDomainBtn.isVisible().catch(() => false)) {
            await familyDomainBtn.click();
            await page.waitForTimeout(350);

            const familyKidsRes = await auditScreen(page, `${vp.name}: /parent-portal (family kids)`, allFailures);
            summary.push({ label: `${vp.name}: /parent-portal (family kids)`, ...familyKidsRes });

            const fontBtnRect = await page.evaluate(() => {
              const btn = document.querySelector('.kid-reading-font-btn');
              if (!btn) return null;
              const r = btn.getBoundingClientRect();
              return { w: r.width, h: r.height };
            });
            if (fontBtnRect && (fontBtnRect.w < 23.5 || fontBtnRect.h < 23.5)) {
              customFailures.push(`${vp.name}: .kid-reading-font-btn below 24x24px (${JSON.stringify(fontBtnRect)})`);
            }
          }

          // Switch to Tasks tab to verify .admin-school-days-btn
          const tasksTab = page.locator('#admin-tab-tasks');
          if (await tasksTab.isVisible().catch(() => false)) {
            await tasksTab.click();
            await page.waitForTimeout(350);
            const tasksRes = await auditScreen(page, `${vp.name}: /parent-portal (tasks)`, allFailures);
            summary.push({ label: `${vp.name}: /parent-portal (tasks)`, ...tasksRes });
          }

          // Open Safety & Screen Time -> Security & Access (SettingsTabPanel)
          const safetyDomainBtn = page.locator('#admin-domain-safety');
          if (await safetyDomainBtn.isVisible().catch(() => false)) {
            await safetyDomainBtn.click();
            await page.waitForTimeout(300);
            const securityTab = page.locator('#admin-tab-security');
            if (await securityTab.isVisible().catch(() => false)) {
              await securityTab.click();
              await page.waitForTimeout(350);
              const securityRes = await auditScreen(page, `${vp.name}: /parent-portal (settings/security)`, allFailures);
              summary.push({ label: `${vp.name}: /parent-portal (settings/security)`, ...securityRes });
            }
          }

          // Open Household Link Modal to verify #household-force-sync-btn and modal controls
          await page.evaluate(() => {
            window.dispatchEvent(new CustomEvent('open-household-modal'));
          });
          await page.waitForSelector('#household-force-sync-btn', { timeout: 10_000 }).catch(() => null);
          if (await page.locator('#household-force-sync-btn').isVisible().catch(() => false)) {
            await page.waitForTimeout(300);
            const householdRes = await auditScreen(page, `${vp.name}: /parent-portal (household modal)`, allFailures);
            summary.push({ label: `${vp.name}: /parent-portal (household modal)`, ...householdRes });

            const forceSyncRect = await page.evaluate(() => {
              const btn = document.getElementById('household-force-sync-btn');
              if (!btn) return null;
              const r = btn.getBoundingClientRect();
              return { w: r.width, h: r.height };
            });
            if (!forceSyncRect || forceSyncRect.w < 23.5 || forceSyncRect.h < 23.5) {
              customFailures.push(`${vp.name}: #household-force-sync-btn below 24x24px (${JSON.stringify(forceSyncRect)})`);
            }
            if (screenshotsDir && vp.name === 'mobile') {
              await page.screenshot({ path: path.join(screenshotsDir, `touch-targets-household-modal-${vp.name}.png`), fullPage: false });
            }
            await page.keyboard.press('Escape');
            await page.waitForTimeout(200);
          }

          // Open lazy-loaded 3D Studio route (/parent-studio) to verify .studio-dye-btn, .studio-pose-btn, etc.
          const studioLaunchBtn = page.locator('#admin-open-studio-header-btn, #admin-tab-studio').first();
          if (await studioLaunchBtn.isVisible().catch(() => false)) {
            await studioLaunchBtn.click();
            await page.waitForSelector('.studio-dye-btn, .studio-pose-btn, .studio-category-pill', { timeout: 15_000 }).catch(() => null);
            await page.waitForTimeout(450);
            const studioRes = await auditScreen(page, `${vp.name}: /parent-studio`, allFailures);
            summary.push({ label: `${vp.name}: /parent-studio`, ...studioRes });

            // Check dye swatch spacing / non-overlap including scaled active swatch
            const dyeOverlap = await page.evaluate(() => {
              const swatches = Array.from(document.querySelectorAll('.studio-dye-btn'));
              const rects = swatches.map((el) => {
                const r = el.getBoundingClientRect();
                const isScaled = el.classList.contains('scale-110');
                const hitRadius = isScaled ? 17.6 : 16;
                return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, hitRadius, label: el.getAttribute('aria-label') || el.title };
              });
              const overlaps = [];
              for (let i = 0; i < rects.length; i += 1) {
                for (let j = i + 1; j < rects.length; j += 1) {
                  const dist = Math.hypot(rects[i].cx - rects[j].cx, rects[i].cy - rects[j].cy);
                  const minRequired = rects[i].hitRadius + rects[j].hitRadius;
                  if (dist < minRequired - 0.5) {
                    overlaps.push(`${rects[i].label} <-> ${rects[j].label}: ${dist.toFixed(1)}px < ${minRequired.toFixed(1)}px`);
                  }
                }
              }
              return { count: swatches.length, overlaps };
            });

            if (dyeOverlap.overlaps.length > 0) {
              customFailures.push(`${vp.name}: .studio-dye-btn expanded hit boxes overlap: ${dyeOverlap.overlaps.join('; ')}`);
            }

            if (screenshotsDir && vp.name === 'desktop') {
              await page.screenshot({ path: path.join(screenshotsDir, `touch-targets-parent-studio-${vp.name}.png`), fullPage: false });
            }
          }
        }
      }

      // 7. Battle PiP skip overlay (/battle?battleVideoDelay=10)
      await openRoute(page, server.baseUrl, '/battle?battleVideoDelay=10', '#app *');
      const fallbackBtn = page.locator('#battle-preflight-fallback-btn');
      if (await fallbackBtn.isVisible().catch(() => false)) {
        await fallbackBtn.click();
      }
      await page.waitForSelector('#battle-video-skip-btn', { timeout: 10_000 }).catch(() => null);
      if (await page.locator('#battle-video-skip-btn').isVisible().catch(() => false)) {
        await page.waitForTimeout(300);
        const battleRes = await auditScreen(page, `${vp.name}: /battle (PiP skip overlay)`, allFailures);
        summary.push({ label: `${vp.name}: /battle (PiP skip overlay)`, ...battleRes });

        const skipRect = await page.evaluate(() => {
          const btn = document.getElementById('battle-video-skip-btn');
          if (!btn) return null;
          const r = btn.getBoundingClientRect();
          const style = window.getComputedStyle(btn);
          return { w: r.width, h: r.height, display: style.display };
        });
        if (!skipRect || skipRect.display === 'none' || skipRect.w < 23.5 || skipRect.h < 23.5) {
          customFailures.push(`${vp.name}: #battle-video-skip-btn invalid while introPending=true (${JSON.stringify(skipRect)})`);
        }
        if (screenshotsDir && vp.name === 'desktop') {
          await page.screenshot({ path: path.join(screenshotsDir, `touch-targets-battle-pip-${vp.name}.png`), fullPage: false });
        }

        // Clicking Skip ends introPending and must hide #battle-video-skip-btn
        await page.click('#battle-video-skip-btn');
        await page.waitForTimeout(250);
        const hiddenDisplay = await page.evaluate(() => {
          const btn = document.getElementById('battle-video-skip-btn');
          return btn ? window.getComputedStyle(btn).display : 'missing';
        });
        if (hiddenDisplay !== 'none') {
          customFailures.push(`${vp.name}: #battle-video-skip-btn did not hide after skip (display=${hiddenDisplay})`);
        }
      } else {
        customFailures.push(`${vp.name}: #battle-video-skip-btn did not become visible on /battle?battleVideoDelay=10`);
      }

      await context.close();
    }
  } finally {
    await browser.close();
    await server.close();
  }

  return { summary, allFailures, customFailures };
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const screenshotsArg = process.argv.find((arg) => arg.startsWith('--screenshots-dir='));
  const screenshotsDir = screenshotsArg ? screenshotsArg.slice('--screenshots-dir='.length) : null;

  console.log('Running automated Playwright WCAG 2.2 SC 2.5.8 target size check...\n');
  const { summary, allFailures, customFailures } = await runPlaywrightTargetSizeAudit({ screenshotsDir });

  for (const row of summary) {
    const icon = row.violations.length === 0 ? 'OK' : 'FAIL';
    console.log(`  [${icon}] ${row.label} (${row.count} visible controls, ${row.violations.length} violations)`);
  }

  if (allFailures.length > 0 || customFailures.length > 0) {
    console.error('\nTarget size violations found:');
    for (const failure of allFailures) {
      console.error(`\n  Route: ${failure.label}`);
      for (const v of failure.violations) {
        console.error(`    - ${v.selector} ("${v.text}"): ${v.width}x${v.height}px -> ${v.conflicts.map((c) => `${c.otherSelector}: ${c.reason}`).join('; ')}`);
      }
    }
    for (const cf of customFailures) {
      console.error(`  - ${cf}`);
    }
    process.exit(1);
  }

  console.log('\nAll audited routes passed WCAG 2.2 SC 2.5.8 target size checks with 0 violations.');
}
