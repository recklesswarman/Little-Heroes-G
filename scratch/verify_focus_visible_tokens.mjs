// Regression checks for the global focus-visible ring (WCAG 2.2 SC 2.4.7 / 2.4.11):
// shared --focus-ring-* tokens, a global :focus-visible rule, no bare outline
// suppression utilities in markup, and no mouse-click (:focus) rings on buttons.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel, out);
    else if (/\.(js|mjs|html)$/.test(entry.name)) out.push(rel);
  }
  return out;
}

console.log('Verifying global focus-visible tokens and outline suppression cleanup...\n');

// 1. Tokens and global rule in index.css
const css = read('src/styles/index.css');
for (const token of ['--focus-ring-color', '--focus-ring-offset-color', '--focus-ring-width', '--focus-ring-offset']) {
  assert.match(css, new RegExp(`${token}\\s*:`), `index.css must define ${token}`);
}
const baseBlock = css.match(/@layer base\s*\{([\s\S]*?)\n\}/);
assert.ok(baseBlock, 'index.css must have an @layer base block');
assert.match(baseBlock[1], /(^|[\s,]):focus-visible\s*[,{]/m, '@layer base must style every :focus-visible element');
assert.match(baseBlock[1], /outline:\s*var\(--focus-ring-width\)\s+solid\s+var\(--focus-ring-color\)/, 'global ring must use the focus-ring tokens');
assert.match(baseBlock[1], /box-shadow:[^;]*var\(--focus-ring-offset-color\)/, 'global ring must draw the dark inner band (two-colour indicator)');
assert.doesNotMatch(css, /(^|[^-]):focus\s*\{[^}]*outline:\s*(none|0)/, 'no :focus rule may remove the outline');
console.log('  OK index.css defines focus-ring tokens and a global two-colour :focus-visible ring');

// 2. Every remaining `outline: none` in index.css is a deliberate hand-off
//    (.stretched-action delegates to its card; the :has() card/radio-card resets the fallback).
const outlineNone = [...css.matchAll(/([^{}]+)\{[^{}]*outline:\s*(none|0)\b[^}]*\}/g)].map((m) => m[1].trim());
for (const selector of outlineNone) {
  assert.ok(
    /\.stretched-action:focus-visible$|\.interactive-card:focus-within$|\.radio-card:focus-within$/.test(selector),
    `unexpected outline suppression in index.css for selector: ${selector}`
  );
}
assert.match(css, /\.interactive-card:has\(\.stretched-action:focus-visible\)\s*\{[^}]*outline:\s*var\(--focus-ring-width\)/, 'card must re-draw the ring for its stretched action');
assert.match(css, /\.radio-card:has\(input:focus-visible\)\s*\{[^}]*outline:\s*var\(--focus-ring-width\)/, 'radio-card must re-draw the ring for its keyboard-focused radio input');
console.log('  OK index.css only suppresses outlines where a replacement ring is drawn');

// 3. No bare outline suppression utilities in markup.
const files = [...walk('src'), 'index.html'];
const suppress = /(^|[\s"'`])(?:[a-z-]+:)*outline-(?:none|hidden|0)(?=[\s"'`]|$)/m;
for (const rel of files) {
  const src = read(rel);
  const lines = src.split('\n');
  lines.forEach((line, i) => {
    assert.doesNotMatch(line, suppress, `${rel}:${i + 1} suppresses the focus outline`);
    assert.doesNotMatch(line, /outline:\s*(none|0)\b/, `${rel}:${i + 1} sets inline outline: none`);
  });
}
console.log(`  OK no outline-none/outline-hidden/outline-0 utilities in ${files.length} source files`);

// 4. Buttons must not draw a ring on plain :focus (it would show on mouse click).
for (const rel of files) {
  const src = read(rel);
  for (const m of src.matchAll(/<button\b[\s\S]*?>/g)) {
    const cls = (m[0].match(/class="([^"]*)"/) || [])[1] || '';
    assert.doesNotMatch(cls, /(^|\s)focus:ring/, `${rel}: <button> uses focus:ring (shows on mouse click); use focus-visible:ring`);
  }
}
console.log('  OK no <button> draws a focus ring on mouse click');

console.log('\nAll focus-visible checks passed.');
