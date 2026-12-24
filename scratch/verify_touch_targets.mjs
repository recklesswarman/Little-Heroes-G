/**
 * Verification suite for shared WCAG 2.2 SC 2.5.8 / SC 2.5.5 touch target utilities,
 * all 12 updated controls across the 5 affected views, SC 2.5.8 spacing math, and
 * the automated Playwright target size check.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  detectDistBasePath,
  evaluateTargetSizes,
  findChromeExecutable,
  runPlaywrightTargetSizeAudit
} from '../scripts/verify_touch_targets.mjs';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

console.log('Verifying shared touch target utilities and WCAG 2.2 SC 2.5.8 target size checks...\n');

// 1. Verify CSS utilities in src/styles/index.css (Technique C42)
const css = read('src/styles/index.css');
assert.match(
  css,
  /\.touch-target-min\s*\{[^}]*min-width:\s*24px;[^}]*min-height:\s*24px;[^}]*display:\s*inline-flex;/s,
  'src/styles/index.css must define .touch-target-min with 24x24px minimum and inline-flex alignment'
);
assert.match(
  css,
  /\.touch-target-kid\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s,
  'src/styles/index.css must define .touch-target-kid with 44x44px minimum'
);
assert.match(
  css,
  /\.touch-target-expand\s*\{[^}]*position:\s*relative;/s,
  'src/styles/index.css must define .touch-target-expand with position: relative'
);
assert.match(
  css,
  /\.touch-target-expand::after\s*\{[^}]*min-width:\s*32px;[^}]*min-height:\s*32px;/s,
  'src/styles/index.css must define .touch-target-expand::after with at least 32x32px hit box'
);
console.log('  OK src/styles/index.css defines .touch-target-min, .touch-target-kid, and .touch-target-expand');

// 2. Verify all 12 controls across the 5 affected views apply the shared utilities & spacing
const shopSrc = read('src/views/ShopView.js');
assert.match(
  shopSrc,
  /id="shop-sort-select"[^>]*class="[^"]*\btouch-target-kid\b/,
  'ShopView.js must apply .touch-target-kid directly to #shop-sort-select'
);
assert.match(
  shopSrc,
  /id="shop-replay-voice-btn"[^>]*class="[^"]*\btouch-target-min\b/,
  'ShopView.js must apply .touch-target-min to #shop-replay-voice-btn'
);

const bedtimeSrc = read('src/views/BedtimeStoryView.js');
assert.match(
  bedtimeSrc,
  /id="dual-scene-toggle-pill"[^>]*class="[^"]*\bgap-2\b/,
  'BedtimeStoryView.js must apply gap-2 spacing to #dual-scene-toggle-pill'
);
assert.match(
  bedtimeSrc,
  /id="toggle-scene-a-btn"[^>]*class="[^"]*\btouch-target-kid\b/,
  'BedtimeStoryView.js must apply .touch-target-kid to #toggle-scene-a-btn'
);
assert.match(
  bedtimeSrc,
  /id="toggle-scene-b-btn"[^>]*class="[^"]*\btouch-target-kid\b/,
  'BedtimeStoryView.js must apply .touch-target-kid to #toggle-scene-b-btn'
);

const parentSrc = read('src/views/ParentPortalView.js');
assert.match(
  parentSrc,
  /class="[^"]*\badmin-school-days-btn\b[^"]*\btouch-target-min\b/,
  'ParentPortalView.js must apply .touch-target-min to .admin-school-days-btn'
);
assert.match(
  parentSrc,
  /class="[^"]*\bsteering-remove-interest-btn\b[^"]*\btouch-target-expand\b/,
  'ParentPortalView.js must apply .touch-target-expand to .steering-remove-interest-btn'
);
assert.match(
  parentSrc,
  /class="[^"]*\bgap-(?:2\.5|3|4)\b[^"]*"\s+id="steering-interests-container"/,
  'ParentPortalView.js must increase chip spacing on #steering-interests-container'
);
assert.match(
  parentSrc,
  /class="[^"]*\bedit-kid-remove-interest-btn\b[^"]*\btouch-target-expand\b/,
  'ParentPortalView.js must apply .touch-target-expand to .edit-kid-remove-interest-btn'
);
assert.match(
  parentSrc,
  /class="[^"]*\bgap-(?:2\.5|3|4)\b[^"]*"\s+id="edit-kid-interests-container"/,
  'ParentPortalView.js must increase chip spacing on #edit-kid-interests-container'
);

const studioSrc = read('src/views/ParentStudioView.js');
assert.match(
  studioSrc,
  /class="[^"]*\bstudio-edit-chip\b[^"]*\btouch-target-min\b/,
  'ParentStudioView.js must apply .touch-target-min to .studio-edit-chip'
);
assert.match(
  studioSrc,
  /(?:class="|className:\s*[`'"])[^"'`]*\bstudio-dye-btn\b[^"'`]*\btouch-target-expand\b/,
  'ParentStudioView.js must apply .touch-target-expand to .studio-dye-btn'
);
assert.match(
  studioSrc,
  /class="[^"]*\bstudio-pose-btn\b[^"]*\btouch-target-min\b/,
  'ParentStudioView.js must apply .touch-target-min to .studio-pose-btn'
);
assert.match(
  studioSrc,
  /(?:class="|className:\s*[`'"])[^"'`]*\bstudio-boss-duration-btn\b[^"'`]*\btouch-target-min\b/,
  'ParentStudioView.js must apply .touch-target-min to .studio-boss-duration-btn'
);
assert.match(
  studioSrc,
  /(?:class="|className:\s*[`'"])[^"'`]*\bstudio-boss-attack-btn\b[^"'`]*\btouch-target-min\b/,
  'ParentStudioView.js must apply .touch-target-min to .studio-boss-attack-btn'
);

const hqSrc = read('src/views/HeroHQView.js');
assert.match(
  hqSrc,
  /class="[^"]*\bhq-weapon-voice-preview-btn\b[^"]*\btouch-target-min\b/,
  'HeroHQView.js must apply .touch-target-min to .hq-weapon-voice-preview-btn'
);

const battleMediaSrc = read('src/services/battleMediaController.js');
assert.match(
  battleMediaSrc,
  /id="battle-video-skip-btn"[^>]*class="[^"]*\$\{introPending\s*\?\s*'flex'\s*:\s*'hidden'\}[^"]*\btouch-target-min\b/,
  'battleMediaController.js must apply .touch-target-min to #battle-video-skip-btn while keeping flex/hidden toggle'
);

const settingsPanelSrc = read('src/views/SettingsTabPanel.js');
const passkeyMatches = [...settingsPanelSrc.matchAll(/class="[^"]*\bremove-passkey-btn\b[^"]*"/g)];
assert.ok(passkeyMatches.length >= 1, 'SettingsTabPanel.js must render .remove-passkey-btn');
for (const match of passkeyMatches) {
  assert.match(
    match[0],
    /\btouch-target-min\b/,
    'Every .remove-passkey-btn in SettingsTabPanel.js must apply .touch-target-min'
  );
}
assert.match(
  settingsPanelSrc,
  /id="security-manage-devices-btn"[^>]*class="[^"]*\btouch-target-min\b/,
  'SettingsTabPanel.js must apply .touch-target-min to #security-manage-devices-btn'
);
const parentPortalSrc = read('src/views/ParentPortalView.js');
assert.match(
  parentPortalSrc,
  /class="[^"]*\brevoke-ledger-member-btn\b[^"]*\btouch-target-min\b/,
  'ParentPortalView.js must apply .touch-target-min to .revoke-ledger-member-btn'
);
assert.match(
  settingsPanelSrc,
  /class="[^"]*\bkid-reading-font-btn\b[^"]*\btouch-target-min\b/,
  'SettingsTabPanel.js must apply .touch-target-min to .kid-reading-font-btn'
);

const danceSrc = read('src/views/DancePartyView.js');
assert.match(
  danceSrc,
  /data-parent-tip-close="[^"]*"[^>]*class="[^"]*\btouch-target-min\b[^"]*\btouch-target-expand\b/,
  'DancePartyView.js must apply .touch-target-min and .touch-target-expand to data-parent-tip-close'
);

assert.match(
  bedtimeSrc,
  /id="footer-goto-map-btn"[^>]*class="[^"]*\btouch-target-min\b[^"]*\bpy-1\b/,
  'BedtimeStoryView.js must apply .touch-target-min and py-1 to #footer-goto-map-btn'
);
assert.match(
  bedtimeSrc,
  /id="close-reading-saved-btn"[^>]*class="[^"]*\btouch-target-min\b[^"]*\bpy-1\b/,
  'BedtimeStoryView.js must apply .touch-target-min and py-1 to #close-reading-saved-btn'
);

const householdModalSrc = read('src/components/HouseholdLinkModal.js');
assert.match(
  householdModalSrc,
  /id="household-force-sync-btn"[^>]*class="[^"]*\btouch-target-min\b/,
  'HouseholdLinkModal.js must apply .touch-target-min to #household-force-sync-btn'
);
assert.match(
  householdModalSrc,
  /class="flex (?:flex-wrap )?items-center gap-2(?:\s+shrink-0)?">\s*<button id="household-generate-invite-btn"[^>]*class="[^"]*\btouch-target-min\b/,
  'HouseholdLinkModal.js must use gap-2 on the invite button container and apply .touch-target-min to #household-generate-invite-btn'
);
assert.match(
  householdModalSrc,
  /id="household-revoke-invites-btn"[^>]*class="[^"]*\btouch-target-min\b/,
  'HouseholdLinkModal.js must apply .touch-target-min to #household-revoke-invites-btn'
);
assert.match(
  householdModalSrc,
  /id="household-copy-invite-btn"[^>]*class="[^"]*\btouch-target-min\b/,
  'HouseholdLinkModal.js must apply .touch-target-min to #household-copy-invite-btn'
);
console.log('  OK all audited controls across all covered views apply shared touch target utilities and spacing');

// 3. Unit tests for WCAG 2.2 SC 2.5.8 target size & 24px spacing circle evaluator
{
  // Overlapping undersized siblings MUST fail
  const failing = evaluateTargetSizes([
    { selector: 'button.a', tag: 'button', left: 0, top: 0, right: 18, bottom: 18, width: 18, height: 18 },
    { selector: 'button.b', tag: 'button', left: 20, top: 0, right: 38, bottom: 18, width: 18, height: 18 }
  ]);
  assert.equal(failing.length, 2, 'Two 18x18px buttons 2px apart must both fail SC 2.5.8');

  // Spaced undersized siblings (center distance >= 24px) pass SC 2.5.8 spacing rule
  const spacedPass = evaluateTargetSizes([
    { selector: 'button.swatch1', tag: 'button', left: 0, top: 0, right: 20, bottom: 20, width: 20, height: 20 },
    { selector: 'button.swatch2', tag: 'button', left: 34, top: 0, right: 54, bottom: 20, width: 20, height: 20 }
  ]);
  assert.equal(spacedPass.length, 0, 'Two 20x20px swatches with 14px gap (34px centers) must pass SC 2.5.8');

  // Targets >= 24x24px pass regardless of proximity
  const sizedPass = evaluateTargetSizes([
    { selector: 'button.ok1', tag: 'button', left: 0, top: 0, right: 24, bottom: 24, width: 24, height: 24 },
    { selector: 'button.ok2', tag: 'button', left: 24, top: 0, right: 48, bottom: 24, width: 24, height: 24 }
  ]);
  assert.equal(sizedPass.length, 0, 'Adjacent 24x24px buttons must pass SC 2.5.8');

  // Inline links in prose are exempt
  const inlinePass = evaluateTargetSizes([
    { selector: 'a.inline', tag: 'a', left: 0, top: 0, right: 40, bottom: 16, width: 40, height: 16, isInline: true },
    { selector: 'button.near', tag: 'button', left: 0, top: 18, right: 40, bottom: 42, width: 40, height: 24 }
  ]);
  assert.equal(inlinePass.length, 0, 'Inline links inside prose must be exempt per SC 2.5.8');

  // Subpath base detection for dist/ built under GITHUB_ACTIONS=true
  assert.equal(
    detectDistBasePath('<script type="module" src="/Little-Heroes-G/assets/index-abc.js"></script>'),
    '/Little-Heroes-G',
    'detectDistBasePath must detect GitHub Pages subpath base from dist/index.html'
  );
  assert.equal(
    detectDistBasePath('<script type="module" src="/assets/index-abc.js"></script>'),
    '',
    'detectDistBasePath must return empty string for root-hosted dist/index.html'
  );
}
console.log('  OK WCAG 2.2 SC 2.5.8 spacing circle evaluator unit tests passed');

// 4. Live Playwright target size audit (runs whenever Chrome/Chromium is installed)
const chromePath = findChromeExecutable();
if (chromePath) {
  console.log(`  Running live Playwright target size audit with ${chromePath}...`);
  const { summary, allFailures, customFailures } = await runPlaywrightTargetSizeAudit({ rootDir: ROOT });
  for (const row of summary) {
    assert.equal(
      row.violations.length,
      0,
      `WCAG 2.2 SC 2.5.8 violation on ${row.label}: ${JSON.stringify(row.violations)}`
    );
  }
  assert.equal(allFailures.length, 0, `Target size failures: ${JSON.stringify(allFailures)}`);
  assert.equal(customFailures.length, 0, `Custom touch target failures: ${customFailures.join('; ')}`);
  console.log(`  OK Playwright audit passed across ${summary.length} route/viewport checks with 0 violations`);
} else if (process.env.REQUIRE_BROWSER === '1') {
  assert.fail('REQUIRE_BROWSER=1 set, but no Chromium/Chrome binary was found');
} else {
  console.log('  SKIP live Playwright audit (no Chromium/Chrome binary installed in this environment)');
}

console.log('\nAll touch target checks passed.');
