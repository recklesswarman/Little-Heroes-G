#!/usr/bin/env node
// Static lint check that flags empty `catch` blocks (including comment-only blocks)
// and silent `.catch(() => {})` / `.catch(function() {})` calls across src/services/.
// Use `reportError(err, { service, op })` for real failures or `ignoreExpectedError(reason, err)`
// from src/services/telemetryService.js for benign browser fallbacks.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const defaultServicesDir = path.resolve(__dirname, '../src/services');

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
    console.error('\nReplace silent catches with reportError(err, { service, op }) or ignoreExpectedError(reason, err) from src/services/telemetryService.js.');
    process.exit(1);
  }
  console.log(`✅ Zero silent catches found in ${path.relative(process.cwd(), targetDir)}.`);
}
