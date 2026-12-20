/**
 * scratch/verify_tailwind_sources.mjs
 *
 * Verifies scripts/check_tailwind_sources.mjs:
 * 1. Passes on the real repository with zero violations.
 * 2. Fails with a non-zero exit code and exact stylesheet/@source diagnostic when
 *    a required @source directive is removed from index.css or a lazy modal stylesheet.
 * 3. Ignores non-UI utility modules that emit no HTML or CSS classes.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  checkTailwindSources,
  hasUiClasses
} from '../scripts/check_tailwind_sources.mjs';

const ROOT = process.cwd();
const SCRIPT_PATH = path.join(ROOT, 'scripts', 'check_tailwind_sources.mjs');

let passed = 0;
let failures = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

test('real repository passes checkTailwindSources with zero violations', () => {
  const result = checkTailwindSources(ROOT);
  assert.ok(result.checkedStylesheets >= 25, `expected at least 25 mapped stylesheets, got ${result.checkedStylesheets}`);
  assert.deepEqual(result.violations, [], `unexpected violations: ${JSON.stringify(result.violations, null, 2)}`);
});

test('hasUiClasses ignores non-UI helpers and detects class attributes / helpers', () => {
  assert.equal(hasUiClasses('export function escapeHtml(s) { return String(s).replace(/&/g, "&amp;"); }'), false);
  assert.equal(hasUiClasses('// class="text-red-500" in comment only\nexport const x = 1;'), false);
  assert.equal(hasUiClasses('export const html = `<div class="lg:grid-cols-12"></div>`;'), true);
  assert.equal(hasUiClasses('export function apply(el) { el.classList.add("bg-slate-950/95"); }'), true);
  assert.equal(hasUiClasses('export const opts = { labelClass: "text-sm font-bold" };'), true);
});

test('CLI exits non-zero and reports missing @source when a required directive is removed', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-tailwind-sources-'));
  try {
    const write = (rel, content) => {
      const full = path.join(tmpRoot, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, 'utf8');
    };

    write('src/main.js', "import { renderPreview } from './components/PreviewOverlay.js';\nimport { escapeHtml } from './utils/escapeHtml.js';\nexport { renderPreview, escapeHtml };\n");
    write('src/components/PreviewOverlay.js', 'export const renderPreview = () => `<div class="z-[70] bg-slate-950/75"></div>`;\n');
    write('src/utils/escapeHtml.js', 'export const escapeHtml = (v) => String(v);\n');
    write('src/components/HeroPersonalizationPanel.js', 'export const renderPanel = () => `<div class="lg:grid-cols-12 gap-6"></div>`;\n');
    write('src/components/LandingAuthModal.js', "import {\n  renderPanel\n} from './HeroPersonalizationPanel.js';\nexport const renderModal = () => `<section class=\"p-4\">${renderPanel()}</section>`;\n");
    write('src/views/ParentPortalView.js', 'export const renderPortal = () => `<main class="p-4"></main>`;\n');

    write(
      'src/components/modalRegistry.js',
      "const LOADERS = {\n  landing_auth: () => withModalStyles(() => import('./LandingAuthModal.js'), () => import('../styles/landingAuthModal.css'))\n};\n"
    );
    write(
      'src/views/viewRegistry.js',
      "const LOADERS = {\n  parent_portal: () => withViewStyles(() => import('./ParentPortalView.js'), () => import('../styles/parentPortal.css'))\n};\n"
    );

    // Deliberately omit PreviewOverlay.js from index.css and HeroPersonalizationPanel.js from landingAuthModal.css
    write('src/styles/index.css', "@import 'tailwindcss' source(none);\n@source '../main.js';\n");
    write('src/styles/landingAuthModal.css', "@import 'tailwindcss/utilities' layer(utilities) source(none);\n@source '../components/LandingAuthModal.js';\n");
    write('src/styles/parentPortal.css', "@import 'tailwindcss/utilities' layer(utilities) source(none);\n@source '../views/ParentPortalView.js';\n");

    const run = spawnSync(process.execPath, [SCRIPT_PATH, tmpRoot], { encoding: 'utf8' });
    assert.notEqual(run.status, 0, 'CLI must exit non-zero when required @source directives are missing');
    assert.match(run.stderr, /src\/styles\/index\.css: missing src\/components\/PreviewOverlay\.js/);
    assert.match(run.stderr, /@source '\.\.\/components\/PreviewOverlay\.js';/);
    assert.match(run.stderr, /src\/styles\/landingAuthModal\.css: missing src\/components\/HeroPersonalizationPanel\.js/);
    assert.match(run.stderr, /@source '\.\.\/components\/HeroPersonalizationPanel\.js';/);
    assert.doesNotMatch(run.stderr, /escapeHtml\.js/, 'non-UI utility modules must not be flagged');

    // Now add the missing directives and confirm CLI exits 0
    write('src/styles/index.css', "@import 'tailwindcss' source(none);\n@source '../main.js';\n@source '../components/PreviewOverlay.js';\n");
    write('src/styles/landingAuthModal.css', "@import 'tailwindcss/utilities' layer(utilities) source(none);\n@source '../components/LandingAuthModal.js';\n@source '../components/HeroPersonalizationPanel.js';\n");

    const fixedRun = spawnSync(process.execPath, [SCRIPT_PATH, tmpRoot], { encoding: 'utf8' });
    assert.equal(fixedRun.status, 0, `expected exit 0 after restoring @source directives, got stderr:\n${fixedRun.stderr}`);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

console.log(`\nTAILWIND SOURCES RESULTS: ${passed} PASSED, ${failures} FAILED`);
process.exit(failures ? 1 : 0);
