#!/usr/bin/env node
// Static lint check (run by `npm run lint`, so CI runs it) over src/ that flags:
//  - direct `canvas-confetti` imports outside src/utils/safeConfetti.js and src/utils/itemConfetti.js,
//  - any `window.confetti` / `globalThis.confetti` usage,
//  - any hardcoded `behavior: 'smooth'` scroll option (use `getScrollBehavior()` from src/utils/reducedMotion.js).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const defaultSrcDir = path.resolve(__dirname, '../src');

const ALLOWED_CONFETTI_FILES = new Set([
  'src/utils/safeConfetti.js',
  'src/utils/itemConfetti.js'
]);

const CONFETTI_IMPORT_RE = /\b(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]canvas-confetti['"]/g;
const WINDOW_CONFETTI_RE = /\b(?:window|globalThis)\s*\.\s*confetti\b/g;
const SMOOTH_SCROLL_RE = /\bbehavior\s*:\s*(['"`])smooth\1/g;

/**
 * Strips single-line (//) and block (/* ... *\/) comments in O(N) linear time
 * while preserving exact string length and newline positions so line numbers
 * and source slices remain accurate without backtracking regexes.
 */
function stripCommentsPreservingLines(source) {
  const out = [];
  let i = 0;
  const len = source.length;
  let quote = null;

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : '';

    if (quote) {
      out.push(ch);
      if (ch === '\\' && i + 1 < len) {
        out.push(next);
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i += 1;
      continue;
    }

    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch;
      out.push(ch);
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      out.push(' ', ' ');
      i += 2;
      while (i < len && source[i] !== '\n') {
        out.push(' ');
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      out.push(' ', ' ');
      i += 2;
      while (i < len) {
        if (source[i] === '*' && i + 1 < len && source[i + 1] === '/') {
          out.push(' ', ' ');
          i += 2;
          break;
        }
        out.push(source[i] === '\n' ? '\n' : ' ');
        i += 1;
      }
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join('');
}

function walkJsFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkJsFiles(full));
    } else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.mjs'))) {
      results.push(full);
    }
  }
  return results.sort();
}

export function scanReducedMotionSource(source, relPath) {
  const normalizedPath = String(relPath || '').replace(/\\/g, '/');
  const stripped = stripCommentsPreservingLines(source);
  const violations = [];

  const collect = (re, rule) => {
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(stripped)) !== null) {
      const line = source.slice(0, match.index).split('\n').length;
      const snippet = source.slice(match.index, match.index + match[0].length).replace(/\s+/g, ' ').trim().slice(0, 100);
      violations.push({ file: normalizedPath, line, rule, snippet });
    }
  };

  if (!ALLOWED_CONFETTI_FILES.has(normalizedPath)) {
    collect(CONFETTI_IMPORT_RE, 'direct-canvas-confetti-import');
  }
  collect(WINDOW_CONFETTI_RE, 'window-confetti');
  collect(SMOOTH_SCROLL_RE, 'hardcoded-smooth-scroll');

  return violations;
}

export function scanReducedMotion(targetDir = defaultSrcDir) {
  const violations = [];
  const files = walkJsFiles(targetDir);
  for (const filePath of files) {
    const source = fs.readFileSync(filePath, 'utf8');
    const relPath = path.relative(process.cwd(), filePath).replace(/\\/g, '/');
    violations.push(...scanReducedMotionSource(source, relPath));
  }
  return violations;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const targetDir = process.argv[2] ? path.resolve(process.argv[2]) : defaultSrcDir;
  const violations = scanReducedMotion(targetDir);
  if (violations.length > 0) {
    console.error(`❌ Found ${violations.length} reduced-motion lint violation(s) in ${path.relative(process.cwd(), targetDir)}:`);
    for (const v of violations) {
      console.error(`  - ${v.file}:${v.line} [${v.rule}]: ${v.snippet}`);
    }
    console.error('\nUse safeConfetti() from src/utils/safeConfetti.js and getScrollBehavior() from src/utils/reducedMotion.js.');
    process.exit(1);
  }
  console.log(`✅ Zero reduced-motion lint violations found in ${path.relative(process.cwd(), targetDir)}.`);
}
