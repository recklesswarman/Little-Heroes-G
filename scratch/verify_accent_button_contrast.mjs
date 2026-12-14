// Regression checks for WCAG 2.2 SC 1.4.3 (Contrast Minimum) on semantic accent
// buttons and badges: verifies the five paired @utility classes exist in
// src/styles/index.css and blocks bright Tailwind 400/500 backgrounds paired
// with text-white across active files in src/views/ and src/components/.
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

const BRIGHT_BG_CLASSES = new Set([
  'bg-emerald-500',
  'bg-emerald-400',
  'bg-sky-500',
  'bg-rose-500',
  'bg-red-500',
  'bg-amber-500',
  'bg-cyan-500',
]);

// Dead/unimported legacy views excluded from active regression scanning.
const DEAD_FILES = new Set(['src/views/QuestMapView.js']);

function extractClassLists(src) {
  const results = [];
  // 1. Static HTML class="..." attributes (strip ${...} interpolations so
  //    ternary branches are checked independently below).
  for (const m of src.matchAll(/class="([^"]*)"/g)) {
    const raw = m[1];
    const line = src.slice(0, m.index).split('\n').length;
    const staticPart = raw.replace(/\$\{[\s\S]*?\}/g, ' ');
    results.push({ line, classes: staticPart });

    // 2. Quoted string literals inside ${...} interpolations within class="..."
    for (const interp of raw.matchAll(/\$\{([\s\S]*?)\}/g)) {
      for (const lit of interp[1].matchAll(/(['"])([^'"]*)\1/g)) {
        results.push({ line, classes: lit[2] });
      }
    }
  }
  return results;
}

function findLowContrastPairs(src) {
  const violations = [];
  for (const { line, classes } of extractClassLists(src)) {
    const tokens = classes.split(/\s+/).filter(Boolean);
    const hasTextWhite = tokens.includes('text-white');
    if (!hasTextWhite) continue;

    for (const token of tokens) {
      if (BRIGHT_BG_CLASSES.has(token)) {
        violations.push({ line, bg: token, snippet: classes.trim() });
      }
    }
  }
  return violations;
}

console.log('Verifying semantic accent button and badge contrast utilities...\n');

// 1. Verify the five paired @utility classes exist in src/styles/index.css
const css = read('src/styles/index.css');
const expectedUtilities = [
  {
    name: 'btn-accent-primary',
    bg: '--color-primary',
    fg: '--color-on-primary',
    requiresHoverBrightness: true,
  },
  {
    name: 'btn-accent-action',
    bg: '--color-secondary',
    fg: '--color-on-secondary',
    requiresHoverBrightness: true,
  },
  {
    name: 'btn-accent-info',
    bg: '--color-tertiary-container',
    fg: '--color-on-tertiary-fixed',
    requiresHoverBrightness: true,
  },
  {
    name: 'badge-accent-primary',
    bg: '--color-primary',
    fg: '--color-on-primary',
    requiresHoverBrightness: false,
  },
  {
    name: 'badge-accent-alert',
    bg: '--color-error-container',
    fg: '--color-on-error-container',
    requiresHoverBrightness: false,
  },
];

for (const util of expectedUtilities) {
  const re = new RegExp(`@utility\\s+${util.name}\\s*\\{([\\s\\S]*?)\\n\\}`);
  const match = css.match(re);
  assert.ok(match, `src/styles/index.css must define @utility ${util.name}`);
  const body = match[1];
  assert.match(
    body,
    new RegExp(`background-color:\\s*var\\(${util.bg}\\)`),
    `@utility ${util.name} must set background-color: var(${util.bg})`
  );
  assert.match(
    body,
    new RegExp(`color:\\s*var\\(${util.fg}\\)`),
    `@utility ${util.name} must set color: var(${util.fg})`
  );
  if (util.requiresHoverBrightness) {
    assert.match(
      body,
      /&:hover\s*\{[^}]*filter:\s*brightness\(1\.1\)/,
      `@utility ${util.name} must define &:hover { filter: brightness(1.1); }`
    );
  }
}
console.log('  OK src/styles/index.css defines all 5 paired semantic accent utilities');

// 2. Verify target controls use the semantic utilities
assert.match(read('src/views/DashboardView.js'), /habit-ar-launch-btn[\s\S]*?btn-accent-action/);
assert.match(read('src/views/HeroHQView.js'), /badge-accent-primary[^>]*>IN ROOM</);
assert.match(read('src/views/HeroHQView.js'), /hq-equip-item-btn\s+btn-accent-primary/);
assert.match(read('src/views/HeroHQView.js'), /id="hq-speak-trophy-btn"\s+class="btn-accent-primary/);
assert.match(read('src/views/ParentPortalView.js'), /selectedScreenTimeKidId === 'all'[\s\S]*?btn-accent-info/);
assert.match(read('src/views/ParentPortalView.js'), /selectedScreenTimeKidId === h\.id[\s\S]*?btn-accent-info/);
assert.match(read('src/components/ChorePhotoProofModal.js'), /badge-accent-primary[^>]*>[\s\S]*?Ready to Send!/);
assert.match(read('src/components/GiftCrateModal.js'), /badge-accent-alert[^>]*>[\s\S]*?TAP ME!/);
console.log('  OK all 8 accent controls across 5 active files use semantic utilities');

// 3. Scan active files under src/views/ and src/components/ for bright bg + text-white
const activeFiles = [...walk('src/views'), ...walk('src/components')].filter(
  (rel) => !DEAD_FILES.has(rel)
);
const allViolations = [];
for (const rel of activeFiles) {
  const violations = findLowContrastPairs(read(rel));
  for (const v of violations) {
    allViolations.push(`${rel}:${v.line} pairs ${v.bg} with text-white (${v.snippet})`);
  }
}

assert.equal(
  allViolations.length,
  0,
  `Found low-contrast bright bg + text-white combinations:\n  - ${allViolations.join('\n  - ')}`
);
console.log(`  OK scanned ${activeFiles.length} active view/component files with 0 bright-bg + text-white violations`);

// 4. Self-test the scanner so regressions are guaranteed to be caught
const syntheticViolations = findLowContrastPairs('<button class="bg-emerald-500 text-white">Bad</button>');
assert.equal(syntheticViolations.length, 1, 'scanner must catch bright bg + text-white');
const syntheticTernary = findLowContrastPairs('<button class="${active ? \'bg-sky-500 text-white\' : \'bg-slate-800\'}">Bad</button>');
assert.equal(syntheticTernary.length, 1, 'scanner must catch bright bg + text-white inside ternary branches');
console.log('  OK scanner self-test verified');

console.log('\nAll accent button and badge contrast checks passed.');
