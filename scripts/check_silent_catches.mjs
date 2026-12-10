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

const SILENT_CATCH_RE = /(?:\bcatch\s*(?:\([^)]*\))?\s*\{\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\s*)*\}|\.catch\s*\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\s*)*\}\s*\)|\.catch\s*\(\s*function\s*(?:[A-Za-z_$][\w$]*)?\s*\([^)]*\)\s*\{\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\s*)*\}\s*\))/g;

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
    SILENT_CATCH_RE.lastIndex = 0;
    let match;
    while ((match = SILENT_CATCH_RE.exec(source)) !== null) {
      const line = source.slice(0, match.index).split('\n').length;
      const snippet = match[0].replace(/\s+/g, ' ').trim().slice(0, 100);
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
