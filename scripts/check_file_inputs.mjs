#!/usr/bin/env node
// Static accessibility lint check (run by `npm run lint`, so CI runs it) over src/
// and root HTML files that flags:
//  - <input type="file"> elements hidden via `hidden` attribute, `class="...hidden..."`,
//    or `style="...display: none..."` without a matching `data-file-trigger-for="<id>"`
//    button trigger in the same file (sr-only file inputs remain permitted),
//  - any <label> element carrying a prohibited `aria-label` attribute (WCAG 2.2 SC 4.1.2).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const defaultSrcDir = path.resolve(repoRoot, 'src');
const DEFAULT_ROOT_HTML_FILES = ['index.html', 'voice-lab.html'];

/**
 * Strips JS single-line (//) and block (/* ... *\/) comments in O(N) linear time
 * while preserving exact string length and newline positions.
 */
function stripJsCommentsPreservingLines(source) {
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

/**
 * Strips HTML comments (<!-- ... -->) in O(N) linear time while preserving newlines.
 */
function stripHtmlCommentsPreservingLines(source) {
  const out = [];
  let i = 0;
  const len = source.length;

  while (i < len) {
    if (source.startsWith('<!--', i)) {
      const end = source.indexOf('-->', i + 4);
      const stop = end === -1 ? len : end + 3;
      while (i < stop) {
        out.push(source[i] === '\n' ? '\n' : ' ');
        i += 1;
      }
      continue;
    }
    out.push(source[i]);
    i += 1;
  }

  return out.join('');
}

/**
 * Linear-time HTML open-tag extractor for a specific tag name (e.g. 'input', 'label').
 * Handles multi-line tags and quoted attribute values without backtracking regexes.
 */
function extractOpenTags(source, tagName) {
  const tags = [];
  const lower = source.toLowerCase();
  const needle = `<${tagName.toLowerCase()}`;
  const len = source.length;
  let pos = 0;

  while (pos < len) {
    const start = lower.indexOf(needle, pos);
    if (start === -1) break;

    const afterName = start + needle.length;
    const boundary = afterName < len ? source[afterName] : '';
    if (boundary && !/[\s/>]/.test(boundary)) {
      pos = afterName;
      continue;
    }

    let i = afterName;
    let quote = null;
    while (i < len) {
      const ch = source[i];
      if (quote) {
        if (ch === '\\' && i + 1 < len) {
          i += 2;
          continue;
        }
        if (ch === quote) {
          quote = null;
        }
      } else if (ch === '"' || ch === '\'') {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      i += 1;
    }

    if (i >= len) break;
    tags.push({
      start,
      end: i + 1,
      raw: source.slice(start, i + 1),
      attrsText: source.slice(afterName, i)
    });
    pos = i + 1;
  }

  return tags;
}

/**
 * Parses attributes from an HTML tag's attribute substring in linear time.
 * Returns { map: Map<lowerName, value>, bareFlags: Set<lowerName> }.
 */
function parseTagAttributes(attrsText) {
  const map = new Map();
  const bareFlags = new Set();
  const len = attrsText.length;
  let i = 0;

  while (i < len) {
    while (i < len && /[\s/]/.test(attrsText[i])) i += 1;
    if (i >= len) break;

    // Skip template interpolation blocks `${...}` that aren't attribute names
    if (attrsText[i] === '$' && attrsText[i + 1] === '{') {
      let depth = 1;
      i += 2;
      while (i < len && depth > 0) {
        if (attrsText[i] === '{') depth += 1;
        else if (attrsText[i] === '}') depth -= 1;
        i += 1;
      }
      continue;
    }

    const nameStart = i;
    while (i < len && /[a-zA-Z0-9_:-]/.test(attrsText[i])) i += 1;
    const name = attrsText.slice(nameStart, i).toLowerCase();
    if (!name) {
      i += 1;
      continue;
    }

    while (i < len && /\s/.test(attrsText[i])) i += 1;
    if (attrsText[i] === '=') {
      i += 1;
      while (i < len && /\s/.test(attrsText[i])) i += 1;
      let val = '';
      if (attrsText[i] === '"' || attrsText[i] === '\'') {
        const q = attrsText[i];
        i += 1;
        const valStart = i;
        while (i < len && attrsText[i] !== q) {
          if (attrsText[i] === '\\' && i + 1 < len) {
            i += 2;
            continue;
          }
          i += 1;
        }
        val = attrsText.slice(valStart, i);
        if (i < len) i += 1;
      } else {
        const valStart = i;
        while (i < len && !/[\s/>]/.test(attrsText[i])) i += 1;
        val = attrsText.slice(valStart, i);
      }
      map.set(name, val);
    } else {
      bareFlags.add(name);
    }
  }

  return { map, bareFlags };
}

function lineNumberAt(source, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (source[i] === '\n') line += 1;
  }
  return line;
}

function hasTriggerForId(strippedSource, id) {
  if (!id) return false;
  return (
    strippedSource.includes(`data-file-trigger-for="${id}"`) ||
    strippedSource.includes(`data-file-trigger-for='${id}'`)
  );
}

function walkScanFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkScanFiles(full));
    } else if (entry.isFile() && /\.(js|mjs|html)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results.sort();
}

export function scanFileInputsSource(source, relPath) {
  const normalizedPath = String(relPath || '').replace(/\\/g, '/');
  const isHtml = normalizedPath.endsWith('.html');
  const stripped = isHtml
    ? stripHtmlCommentsPreservingLines(source)
    : stripJsCommentsPreservingLines(source);
  const violations = [];

  // Rule 1: Flag hidden <input type="file"> without a matching data-file-trigger-for button.
  for (const tag of extractOpenTags(stripped, 'input')) {
    const { map, bareFlags } = parseTagAttributes(tag.attrsText);
    const inputType = (map.get('type') || '').trim().toLowerCase();
    if (inputType !== 'file') continue;

    const classTokens = (map.get('class') || '').trim().split(/\s+/).filter(Boolean);
    const styleVal = (map.get('style') || '').toLowerCase();
    const hasHiddenAttr = bareFlags.has('hidden') || map.has('hidden');
    const hasHiddenClass = classTokens.includes('hidden');
    const hasDisplayNone = /display\s*:\s*none\b/.test(styleVal);

    if (!hasHiddenAttr && !hasHiddenClass && !hasDisplayNone) {
      continue;
    }

    const inputId = (map.get('id') || '').trim();
    if (!inputId || !hasTriggerForId(stripped, inputId)) {
      const line = lineNumberAt(source, tag.start);
      const snippet = source.slice(tag.start, tag.end).replace(/\s+/g, ' ').trim().slice(0, 120);
      violations.push({
        file: normalizedPath,
        line,
        rule: 'hidden-file-input-without-trigger',
        snippet
      });
    }
  }

  // Rule 2: Flag prohibited aria-label on <label> elements (WCAG 2.2 SC 4.1.2 / aria-prohibited-attr).
  for (const tag of extractOpenTags(stripped, 'label')) {
    const { map } = parseTagAttributes(tag.attrsText);
    if (map.has('aria-label')) {
      const line = lineNumberAt(source, tag.start);
      const snippet = source.slice(tag.start, tag.end).replace(/\s+/g, ' ').trim().slice(0, 120);
      violations.push({
        file: normalizedPath,
        line,
        rule: 'label-aria-label',
        snippet
      });
    }
  }

  return violations;
}

export function scanFileInputs(targetDir = defaultSrcDir, extraFiles = DEFAULT_ROOT_HTML_FILES) {
  const violations = [];
  const files = walkScanFiles(targetDir);
  const seen = new Set(files.map((f) => path.resolve(f)));

  for (const extra of extraFiles) {
    const full = path.isAbsolute(extra) ? extra : path.resolve(repoRoot, extra);
    if (!seen.has(full) && fs.existsSync(full) && fs.statSync(full).isFile()) {
      seen.add(full);
      files.push(full);
    }
  }

  for (const filePath of files) {
    const source = fs.readFileSync(filePath, 'utf8');
    const relPath = path.relative(process.cwd(), filePath).replace(/\\/g, '/');
    violations.push(...scanFileInputsSource(source, relPath));
  }

  return violations;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const targetDir = process.argv[2] ? path.resolve(process.argv[2]) : defaultSrcDir;
  const extraFiles = process.argv[2] ? [] : DEFAULT_ROOT_HTML_FILES;
  const violations = scanFileInputs(targetDir, extraFiles);
  if (violations.length > 0) {
    console.error(`❌ Found ${violations.length} file-input accessibility lint violation(s):`);
    for (const v of violations) {
      console.error(`  - ${v.file}:${v.line} [${v.rule}]: ${v.snippet}`);
    }
    console.error('\nUse renderFileUploadTrigger() + bindFileUploadTriggers() from src/utils/formFieldHelpers.js (or sr-only file inputs) and never set aria-label on <label>.');
    process.exit(1);
  }
  console.log(`✅ Zero file-input accessibility lint violations found in ${path.relative(process.cwd(), targetDir)} and root HTML files.`);
}
