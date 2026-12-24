#!/usr/bin/env node
// Static lint check (run by `npm run lint`, so CI runs it) over all production
// JS, MJS, and TS paths (src/, server/, server.js, redirect/, cloudflare-worker/,
// functions-ledger/src/, functions/src/) that flags:
//  - empty `catch` blocks, including comment-only ones,
//  - silent `.catch(() => {})` / `.catch(function() {})` calls,
//  - `ignoreExpectedError(...)` calls whose reason is not a specific string literal
//    (a variable, a template, or a generic "<module>_fallback" label says nothing about
//    WHY the failure is expected, which would make the rule a rename instead of a review).
// Use `reportError(err, { service, op })` (client), `logger.warn(...)` (server),
// `logEvent('warn', ...)` (worker) for real failures, or
// `ignoreExpectedError('why this failure is expected', err)` for benign expected fallbacks.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

export const DEFAULT_SCAN_TARGETS = Object.freeze([
  path.resolve(repoRoot, 'src'),
  path.resolve(repoRoot, 'server'),
  path.resolve(repoRoot, 'server.js'),
  path.resolve(repoRoot, 'redirect'),
  path.resolve(repoRoot, 'cloudflare-worker'),
  path.resolve(repoRoot, 'functions-ledger/src'),
  path.resolve(repoRoot, 'functions/src')
]);

const SCANNED_EXT_RE = /\.(?:m?js|ts)$/;
const IGNORED_DIRS = new Set(['node_modules', 'dist', 'lib', '.wrangler']);

const IGNORE_CALL_RE = /\bignoreExpectedError\s*\(\s*('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|[^,)]*)/g;
const GENERIC_REASON_RE = /^[A-Za-z0-9]+_fallback$/i;
const MIN_REASON_LENGTH = 8;

/** Returns why an ignoreExpectedError() first argument is not acceptable, or '' if it is. */
export function checkIgnoreReason(rawArg) {
  const arg = String(rawArg || '').trim();
  const m = arg.match(/^(['"])(.*)\1$/s);
  if (!m) return 'reason must be a string literal';
  const reason = m[2].trim();
  if (reason.length < MIN_REASON_LENGTH) return `reason "${reason}" is too short to explain why the failure is expected`;
  if (GENERIC_REASON_RE.test(reason)) return `reason "${reason}" is generic; say why the failure is expected`;
  return '';
}

const SILENT_CATCH_RE = /(?:\bcatch(?:\s*\([^)]*\))?\s*\{\s*\}|\.catch\s*\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{\s*\}\s*\)|\.catch\s*\(\s*function(?:\s+[A-Za-z_$][\w$]*)?\s*\([^)]*\)\s*\{\s*\}\s*\))/g;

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

function walkSourceFiles(targetPath) {
  const results = [];
  if (!fs.existsSync(targetPath)) return results;
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    if (SCANNED_EXT_RE.test(targetPath)) results.push(targetPath);
    return results;
  }
  if (!stat.isDirectory()) return results;
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      results.push(...walkSourceFiles(path.join(targetPath, entry.name)));
    } else if (entry.isFile() && SCANNED_EXT_RE.test(entry.name)) {
      results.push(path.join(targetPath, entry.name));
    }
  }
  return results.sort();
}

export function scanSilentCatches(targets = DEFAULT_SCAN_TARGETS) {
  const targetList = Array.isArray(targets) ? targets : [targets];
  const violations = [];
  const seen = new Set();
  const files = [];
  for (const target of targetList) {
    for (const filePath of walkSourceFiles(target)) {
      const resolved = path.resolve(filePath);
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      files.push(resolved);
    }
  }
  files.sort();

  for (const filePath of files) {
    const source = fs.readFileSync(filePath, 'utf8');
    const stripped = stripCommentsPreservingLines(source);
    SILENT_CATCH_RE.lastIndex = 0;
    let match;
    while ((match = SILENT_CATCH_RE.exec(stripped)) !== null) {
      const line = source.slice(0, match.index).split('\n').length;
      const snippet = source.slice(match.index, match.index + match[0].length).replace(/\s+/g, ' ').trim().slice(0, 100);
      violations.push({
        file: path.relative(process.cwd(), filePath),
        line,
        snippet
      });
    }
    IGNORE_CALL_RE.lastIndex = 0;
    while ((match = IGNORE_CALL_RE.exec(stripped)) !== null) {
      if (/function\s+$/.test(stripped.slice(Math.max(0, match.index - 12), match.index))) continue;
      const problem = checkIgnoreReason(match[1]);
      if (!problem) continue;
      violations.push({
        file: path.relative(process.cwd(), filePath),
        line: source.slice(0, match.index).split('\n').length,
        snippet: `${source.slice(match.index, match.index + match[0].length).replace(/\s+/g, ' ').trim().slice(0, 80)} (${problem})`
      });
    }
  }
  return violations;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const cliArgs = process.argv.slice(2);
  const targets = cliArgs.length > 0 ? cliArgs.map((arg) => path.resolve(arg)) : DEFAULT_SCAN_TARGETS;
  const targetLabel = targets.map((t) => path.relative(process.cwd(), t) || '.').join(', ');
  const violations = scanSilentCatches(targets);
  if (violations.length > 0) {
    console.error(`❌ Found ${violations.length} silent catch violation(s) in ${targetLabel}:`);
    for (const v of violations) {
      console.error(`  - ${v.file}:${v.line}: ${v.snippet}`);
    }
    console.error('\nReplace silent catches with reportError(err, { service, op }) (client), logger.warn(...) (server), logEvent("warn", ...) (worker), or ignoreExpectedError(\'why this failure is expected\', err).');
    process.exit(1);
  }
  console.log(`✅ Zero silent catches found in ${targetLabel}.`);
}
