#!/usr/bin/env node
// Static lint check (run by `npm run lint`, so CI runs it) over src/services/ that flags:
//  - empty `catch` blocks, including comment-only ones,
//  - silent `.catch(() => {})` / `.catch(function() {})` calls,
//  - `ignoreExpectedError(...)` calls whose reason is not a specific string literal
//    (a variable, a template, or a generic "<module>_fallback" label says nothing about
//    WHY the failure is expected, which would make the rule a rename instead of a review).
// Use `reportError(err, { service, op })` for real failures or
// `ignoreExpectedError('why this failure is expected', err)` from
// src/services/telemetryService.js for benign browser fallbacks.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const defaultServicesDir = path.resolve(__dirname, '../src/services');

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

export function scanSilentCatches(targetDir = defaultServicesDir) {
  const violations = [];
  const files = walkJsFiles(targetDir);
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
  const targetDir = process.argv[2] ? path.resolve(process.argv[2]) : defaultServicesDir;
  const violations = scanSilentCatches(targetDir);
  if (violations.length > 0) {
    console.error(`❌ Found ${violations.length} silent catch violation(s) in ${path.relative(process.cwd(), targetDir)}:`);
    for (const v of violations) {
      console.error(`  - ${v.file}:${v.line}: ${v.snippet}`);
    }
    console.error('\nReplace silent catches with reportError(err, { service, op }) or ignoreExpectedError(\'why this failure is expected\', err) from src/services/telemetryService.js.');
    process.exit(1);
  }
  console.log(`✅ Zero silent catches found in ${path.relative(process.cwd(), targetDir)}.`);
}
