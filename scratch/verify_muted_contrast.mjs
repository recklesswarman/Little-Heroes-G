// Regression checks for WCAG 2.2 SC 1.4.3 (Contrast Minimum) and SC 1.4.11
// (Non-text Contrast) on muted labels, input placeholders, empty slots, and
// disabled buttons: verifies the @layer base ::placeholder rule and semantic
// @utility classes in src/styles/index.css, confirms target controls use them,
// and blocks low-contrast muted/placeholder Tailwind classes across active
// files in src/views/ and src/components/.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel, out);
    else if (/\.(js|mjs)$/.test(entry.name)) out.push(rel);
  }
  return out;
}

const FORBIDDEN_CLASS_RE =
  /(?<![\w:/-])(text-slate-500|text-slate-600|text-white\/40|placeholder:text-slate-500|placeholder-slate-500|placeholder:text-white\/40)(?![\w/-])/g;

function stripCommentsPreserveLines(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '');
}

function findForbiddenMutedClasses(src) {
  const cleaned = stripCommentsPreserveLines(src);
  const lines = cleaned.split('\n');
  const rawLines = src.split('\n');
  const violations = [];
  for (let i = 0; i < lines.length; i++) {
    for (const m of lines[i].matchAll(FORBIDDEN_CLASS_RE)) {
      violations.push({
        line: i + 1,
        token: m[1],
        snippet: rawLines[i].trim(),
      });
    }
  }
  return violations;
}

console.log('Verifying semantic muted contrast tokens, base placeholder rule, and static guard...\n');

// 1. Verify @layer base ::placeholder rule and accessible contrast @utility rules
const indexCss = read('src/styles/index.css');
const css = indexCss.includes("@import './theme.css'")
  ? `${indexCss}\n${read('src/styles/theme.css')}`
  : indexCss;

const baseLayerMatch = indexCss.match(/@layer\s+base\s*\{([\s\S]*?)\n\}/);
assert.ok(baseLayerMatch, 'src/styles/index.css must define @layer base');
const baseLayerBody = baseLayerMatch[1];
const placeholderRuleMatch = baseLayerBody.match(
  /input::placeholder,\s*textarea::placeholder\s*\{([^}]*)\}/
);
assert.ok(
  placeholderRuleMatch,
  '@layer base must define input::placeholder, textarea::placeholder'
);
assert.match(
  placeholderRuleMatch[1],
  /color:\s*var\(--color-on-surface-variant\)/,
  '@layer base ::placeholder must set color: var(--color-on-surface-variant)'
);
assert.match(
  placeholderRuleMatch[1],
  /opacity:\s*1\b/,
  '@layer base ::placeholder must set opacity: 1 for Firefox compatibility'
);
console.log('  OK @layer base defines dark-surface ::placeholder rule with opacity: 1');

const textMutedMatch = css.match(/@utility\s+text-muted-accessible\s*\{([\s\S]*?)\n\}/);
assert.ok(textMutedMatch, 'src/styles/index.css must define @utility text-muted-accessible');
assert.match(
  textMutedMatch[1],
  /color:\s*var\(--color-slate-300,\s*#cbd5e1\)/,
  '@utility text-muted-accessible must set color: var(--color-slate-300, #cbd5e1)'
);

const placeholderMutedMatch = css.match(
  /@utility\s+placeholder-muted-accessible\s*\{([\s\S]*?)\n\}/
);
assert.ok(
  placeholderMutedMatch,
  'src/styles/index.css must define @utility placeholder-muted-accessible'
);
assert.match(
  placeholderMutedMatch[1],
  /&::placeholder\s*\{[^}]*color:\s*var\(--color-on-surface-variant\)/,
  '@utility placeholder-muted-accessible must set color: var(--color-on-surface-variant) on &::placeholder'
);
assert.match(
  placeholderMutedMatch[1],
  /&::placeholder\s*\{[^}]*opacity:\s*1\b/,
  '@utility placeholder-muted-accessible must set opacity: 1 on &::placeholder'
);

const slotEmptyMatch = css.match(/@utility\s+slot-empty-accessible\s*\{([\s\S]*?)\n\}/);
assert.ok(slotEmptyMatch, 'src/styles/index.css must define @utility slot-empty-accessible');
assert.match(
  slotEmptyMatch[1],
  /border-color:\s*var\(--color-outline\)/,
  '@utility slot-empty-accessible must set border-color: var(--color-outline)'
);
assert.match(
  slotEmptyMatch[1],
  /color:\s*var\(--color-on-surface-variant\)/,
  '@utility slot-empty-accessible must set color: var(--color-on-surface-variant)'
);

const btnDisabledMatch = css.match(/@utility\s+btn-disabled-surface\s*\{([\s\S]*?)\n\}/);
assert.ok(btnDisabledMatch, 'src/styles/index.css must define @utility btn-disabled-surface');
assert.match(
  btnDisabledMatch[1],
  /background-color:\s*var\(--color-surface-container-highest\)/,
  '@utility btn-disabled-surface must set background-color: var(--color-surface-container-highest)'
);
assert.match(
  btnDisabledMatch[1],
  /color:\s*var\(--color-on-surface-variant\)/,
  '@utility btn-disabled-surface must set color: var(--color-on-surface-variant)'
);
console.log('  OK src/styles/index.css defines all semantic muted/placeholder/slot/disabled utilities');

// 2. Verify target views and modals use the semantic utilities
const onboardingSrc = read('src/components/OnboardingWizardModal.js');
assert.match(onboardingSrc, /'text-muted-accessible font-medium'/);
assert.match(onboardingSrc, /id="onboarding-hero-name-input"[\s\S]*?placeholder-muted-accessible/);

const fridgeSrc = read('src/views/FridgeDisplayView.js');
assert.match(fridgeSrc, /text-muted-accessible">Space picture of the day:/);
assert.match(fridgeSrc, /text-muted-accessible">From /);
assert.match(fridgeSrc, /text-muted-accessible font-bold">Add your Google Calendar on the Pi to see the week here\./);
assert.match(fridgeSrc, /text-muted-accessible font-bold">Add your Google Calendar on the Pi to see the month here\./);

const heroHqSrc = read('src/views/HeroHQView.js');
assert.doesNotMatch(
  heroHqSrc,
  /opacity-70[^>]*data-pin-slot/,
  'Empty trophy spotlight buttons in HeroHQView.js must not use opacity-70'
);
assert.match(heroHqSrc, /border-2 border-dashed slot-empty-accessible/);
assert.match(heroHqSrc, /border border-dashed slot-empty-accessible/);
assert.match(heroHqSrc, /bg-surface-container\/70 border-2 border-dashed slot-empty-accessible/);

const profileSrc = read('src/views/ProfileView.js');
assert.match(profileSrc, /id="profile-hero-name-input"[\s\S]*?placeholder-muted-accessible/);
assert.match(profileSrc, /text-muted-accessible uppercase">\$\{escapeHtml\(theme\.bannerPattern\)\} Skin/);
assert.match(
  profileSrc,
  /<button[^>]*\bdisabled\b[^>]*class="[^"]*\bbtn-disabled-surface\b[^"]*"[^>]*>\s*Equipped\s*<\/button>/
);

const bedtimeSrc = read('src/views/BedtimeStoryView.js');
assert.match(bedtimeSrc, /id="custom-bedtime-wish-input"[\s\S]*?placeholder-muted-accessible/);
assert.match(bedtimeSrc, /radio_button_unchecked[\s\S]*?text-muted-accessible/);
assert.match(bedtimeSrc, /'check_circle' : 'circle'[\s\S]*?text-muted-accessible/);
assert.match(bedtimeSrc, /'data-toggle-fav':\s*readingSavedStory\.id[\s\S]*?text-muted-accessible/);
assert.match(bedtimeSrc, /'data-toggle-fav':\s*story\.id[\s\S]*?text-muted-accessible/);
console.log('  OK target controls across OnboardingWizardModal, FridgeDisplayView, HeroHQView, ProfileView, and BedtimeStoryView verified');

// 3. Scan active files under src/views/ and src/components/ for forbidden low-contrast classes
const activeFiles = [...walk('src/views'), ...walk('src/components')];
const allViolations = [];
for (const rel of activeFiles) {
  const violations = findForbiddenMutedClasses(read(rel));
  for (const v of violations) {
    allViolations.push(`${rel}:${v.line} uses forbidden class ${v.token} (${v.snippet})`);
  }
}

assert.equal(
  allViolations.length,
  0,
  `Found low-contrast muted/placeholder classes in active views/components:\n  - ${allViolations.join('\n  - ')}`
);
console.log(`  OK scanned ${activeFiles.length} active view/component files with 0 low-contrast muted/placeholder violations`);

// 4. Self-test the scanner so regressions are guaranteed to be caught
assert.equal(
  findForbiddenMutedClasses('<p class="text-slate-500">Bad</p>').length,
  1,
  'scanner must catch text-slate-500'
);
assert.equal(
  findForbiddenMutedClasses("const cls = active ? 'text-white' : 'text-slate-600';").length,
  1,
  'scanner must catch text-slate-600 in JS expressions'
);
assert.equal(
  findForbiddenMutedClasses("renderIcon('add', { className: 'text-xl text-white/40' })").length,
  1,
  'scanner must catch text-white/40 in renderIcon className'
);
assert.equal(
  findForbiddenMutedClasses('<input class="placeholder:text-slate-500 placeholder-slate-500 placeholder:text-white/40" />').length,
  3,
  'scanner must catch all forbidden placeholder classes'
);
assert.equal(
  findForbiddenMutedClasses('// comment mentioning text-slate-500 is ignored\n/* text-white/40 */').length,
  0,
  'scanner must ignore comments'
);
console.log('  OK scanner self-test verified');

console.log('\nAll muted text, placeholder, and empty-slot contrast checks passed.');
