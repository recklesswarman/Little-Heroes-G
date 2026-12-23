#!/usr/bin/env node
// Static accessibility guardrail check (run by `npm run lint`, so CI runs it) over src/
// that flags:
//  - raw <button> elements with custom `data-*-tab` attributes that lack `role="tab"`
//    or `aria-current` (bypassing `renderTabList` in src/utils/ariaControls.js),
//  - click-only `querySelectorAll('[data-*-tab...]')` tab listeners in files that do
//    not import `bindTabList` or `attachTabListKeyboard` from ariaControls.js,
//  - imperative toggle icon glyph swaps (`play_arrow`/`pause`, `volume_off`/`volume_up`)
//    in files that neither call `syncToggleButton`/`syncTimingControls` nor update
//    `aria-pressed`/`aria-checked`,
//  - raw <button> filter/selector controls that omit `aria-pressed`/`aria-selected`/`aria-current`
//    (bypassing `renderToggleGroup` / `renderToggleButton`),
//  - raw <button> drawer/disclosure triggers that omit `aria-expanded`
//    (bypassing `renderDisclosureButton` / `disclosureTriggerAttrs`).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const defaultSrcDir = path.resolve(__dirname, '../src');

const SKIPPED_FILES = new Set([
  'src/utils/ariaControls.js'
]);

const CUSTOM_TAB_ATTR_RE = /^data-[a-z0-9-]+-tab$/;
const CUSTOM_TAB_SELECTOR_RE = /querySelectorAll\s*\(\s*(['"`])\[data-[a-z0-9-]+-tab(?:=[^\]]+)?\]\1\s*\)/g;
const TOGGLE_ICON_SWAP_RE = /\.textContent\s*=\s*[^;\n]*(?:['"`](?:play_arrow|pause|volume_off|volume_up)['"`])/g;
const RAW_FILTER_ATTR_RE = /^(?:data-(?:[a-z0-9-]+-)?filter|data-screentime-kid|data-villain-id)$/;
const RAW_FILTER_CLASS_RE = /\b(?:[a-z0-9-]+-filter-btn|villain-switch-btn|screentime-kid-pill)\b/;
const RAW_DRAWER_ATTR_RE = /^(?:data-(?:[a-z0-9-]+-)?drawer|data-inspect-artifact-id)$/;
const RAW_DRAWER_CLASS_RE = /\b[a-z0-9-]+-(?:drawer|dock)-(?:btn|toggle)\b/;
const RAW_DRAWER_ID_RE = /^(?:mobile-)?action-(?:feed|bath|wardrobe|roster|expedition|workout)(?:-dock)?-btn$/;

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
 * Linear-time HTML open-tag extractor for a specific tag name (e.g. 'button').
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
      } else if (ch === '$' && i + 1 < len && source[i + 1] === '{') {
        let depth = 1;
        i += 2;
        while (i < len && depth > 0) {
          if (source[i] === '{') depth += 1;
          else if (source[i] === '}') depth -= 1;
          i += 1;
        }
        continue;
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
 */
function parseTagAttributes(attrsText) {
  const map = new Map();
  const bareFlags = new Set();
  const len = attrsText.length;
  let i = 0;

  while (i < len) {
    while (i < len && /[\s/]/.test(attrsText[i])) i += 1;
    if (i >= len) break;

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

function walkJsFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkJsFiles(full));
    } else if (entry.isFile() && /\.(js|mjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results.sort();
}

export function scanAriaControlsSource(source, relPath) {
  const normalizedPath = String(relPath || '').replace(/\\/g, '/');
  if (SKIPPED_FILES.has(normalizedPath)) {
    return [];
  }

  const stripped = stripJsCommentsPreservingLines(source);
  const violations = [];

  // Rule 1, 4, 5: Inspect raw <button> open tags for unmigrated tabs, filter/selector
  // toggles, and drawer/panel disclosure triggers.
  for (const tag of extractOpenTags(stripped, 'button')) {
    const { map, bareFlags } = parseTagAttributes(tag.attrsText);
    const attrNames = [...map.keys(), ...bareFlags];
    const className = map.get('class') || '';
    const id = (map.get('id') || '').trim();
    const snippet = source.slice(tag.start, tag.end).replace(/\s+/g, ' ').trim().slice(0, 120);

    // Rule 1: Raw <button> carrying a custom `data-*-tab` attribute
    // without `role="tab"` or `aria-current` (should use renderTabList).
    const customTabAttr = attrNames.find((attr) => CUSTOM_TAB_ATTR_RE.test(attr));
    if (customTabAttr) {
      const role = (map.get('role') || '').trim().toLowerCase();
      const hasAriaCurrent =
        map.has('aria-current') || /aria-current\s*=/.test(tag.attrsText);
      if (role !== 'tab' && !hasAriaCurrent) {
        violations.push({
          file: normalizedPath,
          line: lineNumberAt(source, tag.start),
          rule: 'raw-custom-tab-button',
          snippet
        });
      }
    }

    // Rule 4: Raw <button> filter or selector control omitting pressed/selected/current state.
    const isFilterButton =
      attrNames.some((attr) => RAW_FILTER_ATTR_RE.test(attr)) ||
      RAW_FILTER_CLASS_RE.test(className);
    if (isFilterButton) {
      const hasSelectionState =
        map.has('aria-pressed') ||
        map.has('aria-selected') ||
        map.has('aria-current') ||
        /aria-(?:pressed|selected|current)\s*=/.test(tag.attrsText);
      if (!hasSelectionState) {
        violations.push({
          file: normalizedPath,
          line: lineNumberAt(source, tag.start),
          rule: 'raw-filter-toggle-button',
          snippet
        });
      }
    }

    // Rule 5: Raw <button> drawer or disclosure trigger omitting `aria-expanded`.
    const isDrawerButton =
      attrNames.some((attr) => RAW_DRAWER_ATTR_RE.test(attr)) ||
      RAW_DRAWER_CLASS_RE.test(className) ||
      RAW_DRAWER_ID_RE.test(id);
    if (isDrawerButton) {
      const hasExpandedState =
        map.has('aria-expanded') ||
        /aria-expanded\s*=|\bdisclosureTriggerAttrs\s*\(/.test(tag.attrsText);
      if (!hasExpandedState) {
        violations.push({
          file: normalizedPath,
          line: lineNumberAt(source, tag.start),
          rule: 'raw-drawer-disclosure-button',
          snippet
        });
      }
    }
  }

  // Rule 2: Flag click-only `querySelectorAll('[data-*-tab]')` listeners in files
  // that do not use `bindTabList` or `attachTabListKeyboard`.
  const usesSharedTabKeyboard = /\b(?:bindTabList|attachTabListKeyboard)\b/.test(stripped);
  if (!usesSharedTabKeyboard) {
    CUSTOM_TAB_SELECTOR_RE.lastIndex = 0;
    let match;
    while ((match = CUSTOM_TAB_SELECTOR_RE.exec(stripped)) !== null) {
      violations.push({
        file: normalizedPath,
        line: lineNumberAt(source, match.index),
        rule: 'click-only-custom-tab-listener',
        snippet: source.slice(match.index, match.index + match[0].length).replace(/\s+/g, ' ').trim().slice(0, 120)
      });
    }
  }

  // Rule 3: Flag imperative toggle icon glyph swaps without ARIA state sync
  // (`syncToggleButton`, `syncTimingControls`, or `setAttribute('aria-pressed'|'aria-checked', ...)`).
  const hasAriaToggleSync =
    /\b(?:syncToggleButton|syncTimingControls)\b/.test(stripped) ||
    /setAttribute\s*\(\s*(['"`])aria-(?:pressed|checked)\1/.test(stripped);
  if (!hasAriaToggleSync) {
    TOGGLE_ICON_SWAP_RE.lastIndex = 0;
    let match;
    while ((match = TOGGLE_ICON_SWAP_RE.exec(stripped)) !== null) {
      violations.push({
        file: normalizedPath,
        line: lineNumberAt(source, match.index),
        rule: 'toggle-handler-without-aria-sync',
        snippet: source.slice(match.index, match.index + match[0].length).replace(/\s+/g, ' ').trim().slice(0, 120)
      });
    }
  }

  return violations;
}

export function scanAriaControls(targetDir = defaultSrcDir) {
  const violations = [];
  const files = walkJsFiles(targetDir);
  for (const filePath of files) {
    const source = fs.readFileSync(filePath, 'utf8');
    const relPath = path.relative(process.cwd(), filePath).replace(/\\/g, '/');
    violations.push(...scanAriaControlsSource(source, relPath));
  }
  return violations;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const targetDir = process.argv[2] ? path.resolve(process.argv[2]) : defaultSrcDir;
  const violations = scanAriaControls(targetDir);
  if (violations.length > 0) {
    console.error(`❌ Found ${violations.length} ARIA controls lint violation(s) in ${path.relative(process.cwd(), targetDir)}:`);
    for (const v of violations) {
      console.error(`  - ${v.file}:${v.line} [${v.rule}]: ${v.snippet}`);
    }
    console.error('\nUse renderTabList(), renderTabPanel(), bindTabList(), renderToggleButton(), renderToggleGroup(), syncToggleButton(), disclosureTriggerAttrs(), and renderDisclosureButton() from src/utils/ariaControls.js.');
    process.exit(1);
  }
  console.log(`✅ Zero ARIA controls lint violations found in ${path.relative(process.cwd(), targetDir)}.`);
}
