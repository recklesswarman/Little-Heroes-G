#!/usr/bin/env node
// Builds the list of Material Symbols icons the app uses, so the icon font can be downloaded with only those icons
// (about 55 KB instead of about 4 MB for the full font).
//
// It scans the app's source for every word that is a real icon name (quoted strings, text between tags, `x || 'name'`
// fallbacks), keeps the ones in scripts/data/material-symbols-outlined.codepoints (Google's list of icon names), then
// writes src/data/materialIconSubset.js and the font link in index.html. Including an extra icon is harmless; leaving
// one out would show its name as text, so scratch/verify_page_weight.mjs fails when the list is out of date.
//
//   node scripts/build-icon-subset.mjs          rewrite both files
//   node scripts/build-icon-subset.mjs --check  exit 1 if either file is out of date (used by the tests)
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CODEPOINTS = path.join(ROOT, 'scripts/data/material-symbols-outlined.codepoints');
const OUT = path.join(ROOT, 'src/data/materialIconSubset.js');
const HTML = path.join(ROOT, 'index.html');
// Axes the app uses: its CSS pins weight 600, optical size 24 and grade 0 and only switches FILL between 0 and 1.
export const ICON_FONT_AXES = 'opsz,wght,FILL,GRAD@24,600,0..1,0';
// Always available: the fallback for any icon name that is not in the list (see safeIconName).
const ALWAYS = ['stars', 'shield', 'help'];

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return walk(p);
    return /\.(js|css|html)$/.test(d.name) ? [p] : [];
  });
}

function addQuotedTokens(str, tokens) {
  for (const m of str.matchAll(/['"`]([a-z0-9_]{2,40})['"`]/g)) tokens.add(m[1]);
}

export function scanIconNames() {
  const valid = new Set(readFileSync(CODEPOINTS, 'utf8').split('\n').map((l) => l.split(' ')[0]).filter(Boolean));
  const files = [...walk(path.join(ROOT, 'src')), HTML];
  const tokens = new Set(ALWAYS);
  for (const f of files) {
    if (f === OUT) continue;
    const s = readFileSync(f, 'utf8');
    // 1. Text and template expressions inside .material-symbols-outlined elements
    for (const m of s.matchAll(/<[^>]*material-symbols-outlined[^>]*>([\s\S]*?)<\/[a-z]+>/g)) {
      const inner = m[1].trim();
      if (/^[a-z0-9_]{2,40}$/.test(inner)) tokens.add(inner);
      addQuotedTokens(inner, tokens);
    }
    // 2. Icon property/variable/.textContent assignments and safeIconName(..., fallback) calls
    for (const m of s.matchAll(/(?:\b[a-zA-Z0-9_]*[Ii]con[a-zA-Z0-9_]*(?:\.textContent)?\s*[:=]\s*|\bsafeIconName\s*\([^)]*,\s*)([^\n;},]+)/g)) {
      addQuotedTokens(m[1], tokens);
    }
    // 3. *Icon(...) helper function return statements (e.g. getDeviceIcon)
    for (const m of s.matchAll(/function\s+[a-zA-Z0-9_]*Icon[a-zA-Z0-9_]*\s*\([^)]*\)\s*\{([\s\S]*?)\n\}/g)) {
      for (const r of m[1].matchAll(/return\s+([^;\n]+)/g)) addQuotedTokens(r[1], tokens);
    }
    // 4. <select id="...icon..."> option values (e.g. reward motif selector)
    for (const m of s.matchAll(/<select\b[^>]*id=['"][^'"]*icon[^'"]*['"][^>]*>([\s\S]*?)<\/select>/gi)) {
      for (const o of m[1].matchAll(/value=['"]([a-z0-9_]{2,40})['"]/g)) tokens.add(o[1]);
    }
    // 5. showReward(..., 'icon') calls
    for (const m of s.matchAll(/\.showReward\s*\(([\s\S]*?)\);/g)) {
      addQuotedTokens(m[1], tokens);
    }
    // 6. TabletInternetCard btn('action', 'icon', 'label') helper calls
    for (const m of s.matchAll(/\bbtn\s*\(\s*['"][^'"]*['"]\s*,\s*['"]([a-z0-9_]{2,40})['"]/g)) {
      tokens.add(m[1]);
    }
    // 7. Shared icon helper calls: renderIcon(nameExpr, opts) and createIconElement(nameExpr, opts)
    for (const m of s.matchAll(/\b(?:renderIcon|createIconElement)\s*\(/g)) {
      let i = m.index + m[0].length;
      let depth = 1;
      let firstArgEnd = -1;
      let callEnd = -1;
      for (; i < s.length && depth > 0; i++) {
        const ch = s[i];
        if (ch === '(' || ch === '{' || ch === '[') depth++;
        else if (ch === ')' || ch === '}' || ch === ']') {
          depth--;
          if (depth === 0) callEnd = i;
        } else if (ch === ',' && depth === 1 && firstArgEnd === -1) {
          firstArgEnd = i;
        }
      }
      if (callEnd === -1) continue;
      const firstArg = s.slice(m.index + m[0].length, firstArgEnd === -1 ? callEnd : firstArgEnd);
      addQuotedTokens(firstArg, tokens);
      if (firstArgEnd !== -1) {
        const opts = s.slice(firstArgEnd + 1, callEnd);
        for (const fb of opts.matchAll(/\bfallback\s*:\s*['"`]([a-z0-9_]{2,40})['"`]/g)) {
          tokens.add(fb[1]);
        }
      }
    }
  }
  return [...tokens].filter((t) => valid.has(t)).sort();
}

export function fontHref(names) {
  return `https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:${ICON_FONT_AXES}&icon_names=${names.join(',')}&display=swap`;
}

function moduleText(names) {
  return `// Generated by scripts/build-icon-subset.mjs -- do not edit by hand; run \`node scripts/build-icon-subset.mjs\`.
// The Material Symbols icons the app uses. index.html downloads the icon font with only these icons.

export const MATERIAL_ICON_NAMES = Object.freeze(${JSON.stringify(names)});

const NAMES = new Set(MATERIAL_ICON_NAMES);

/** The icon name when it is in the downloaded font, else \`fallback\` (a name the AI or saved data made up would show as text). */
export function safeIconName(name, fallback = 'stars') {
  const n = typeof name === 'string' ? name.trim().toLowerCase() : '';
  return NAMES.has(n) ? n : (NAMES.has(fallback) ? fallback : 'stars');
}
`;
}

const LINK_RE = /href="https:\/\/fonts\.googleapis\.com\/css2\?family=Material\+Symbols\+Outlined[^"]*"/g;

export function build({ check = false } = {}) {
  const names = scanIconNames();
  const wantModule = moduleText(names);
  const html = readFileSync(HTML, 'utf8');
  if (!LINK_RE.test(html)) throw new Error('index.html: Material Symbols link not found');
  LINK_RE.lastIndex = 0;
  const wantHtml = html.replace(LINK_RE, `href="${fontHref(names)}"`);
  let current = '';
  try { current = readFileSync(OUT, 'utf8'); } catch { current = ''; }
  const stale = current !== wantModule || html !== wantHtml;
  if (check) return { stale, names };
  writeFileSync(OUT, wantModule);
  writeFileSync(HTML, wantHtml);
  return { stale, names };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const check = process.argv.includes('--check');
  const { stale, names } = build({ check });
  if (check && stale) {
    console.error('The icon list is out of date: run `node scripts/build-icon-subset.mjs`.');
    process.exit(1);
  }
  console.log(`${names.length} icons${check ? ' (up to date)' : ' written to src/data/materialIconSubset.js and index.html'}`);
}
