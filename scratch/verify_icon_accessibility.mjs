// Icon accessibility guard: ensures all Material Symbols icons are hidden from screen readers
// (WCAG 2.2 SC 1.1.1 / Failure F38) via src/utils/icon.js and all icon-only buttons expose
// programmatic accessible names (WCAG 2.2 SC 4.1.2 / Failure F68).
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderIcon, createIconElement, renderIconButton } from '../src/utils/icon.js';
import { MATERIAL_ICON_NAMES } from '../src/data/materialIconSubset.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function walkJs(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return walkJs(p);
    return d.name.endsWith('.js') ? [p] : [];
  });
}

const isIconHelper = (file) => file.replace(/\\/g, '/').endsWith('src/utils/icon.js');

// Text of a call's arguments, from just after "(" to its matching ")" (skips quoted strings).
function callArgs(src, start) {
  let i = start;
  let depth = 1;
  for (; i < src.length && depth > 0; i++) {
    const ch = src[i];
    if (ch === '(' || ch === '{' || ch === '[') depth++;
    else if (ch === ')' || ch === '}' || ch === ']') depth--;
    else if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      for (i++; i < src.length && src[i] !== quote; i++) if (src[i] === '\\') i++;
    }
  }
  return src.slice(start, i - 1);
}

function firstArgument(args) {
  let depth = 0;
  for (let i = 0; i < args.length; i++) {
    const ch = args[i];
    if (ch === '(' || ch === '{' || ch === '[') depth++;
    else if (ch === ')' || ch === '}' || ch === ']') depth--;
    else if (ch === ',' && depth === 0) return args.slice(0, i);
    else if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      for (i++; i < args.length && args[i] !== quote; i++) if (args[i] === '\\') i++;
    }
  }
  return args;
}

/** Quoted icon names in an icon expression (operands of comparisons are not icons). */
function quotedIconNames(expr) {
  const withoutComparisons = expr
    .replace(/[!=]==?\s*(['"])[^'"]*\1/g, '')
    .replace(/(['"])[^'"]*\1\s*[!=]==?/g, '');
  return [...withoutComparisons.matchAll(/(['"])([^'"]*)\1/g)].map((m) => m[2]);
}

function stripRenderIconCalls(str) {
  let out = '';
  let i = 0;
  while (i < str.length) {
    if (str.startsWith('${renderIcon(', i)) {
      let depth = 1;
      i += 2;
      while (i < str.length && depth > 0) {
        if (str[i] === '{') depth++;
        else if (str[i] === '}') depth--;
        i++;
      }
    } else {
      out += str[i++];
    }
  }
  return out;
}

function isHiddenSpanTag(tag) {
  if (!/^span\b/i.test(tag)) return false;
  if (tag.includes('material-symbols-outlined')) return true;
  if (/\baria-hidden\s*=\s*["']true["']/i.test(tag)) return true;
  const classMatch = tag.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  const cls = classMatch ? (classMatch[1] ?? classMatch[2] ?? '') : '';
  if (!cls) return false;
  const tokens = cls.split(/\s+/);
  return tokens.includes('hidden') && tokens.some((t) => /^(?:sm|md|lg|xl|2xl|min-\[[^\]]+\]):/.test(t));
}

function stripHtmlMarkup(str) {
  let out = '';
  let i = 0;
  let hiddenSpanDepth = 0;
  while (i < str.length) {
    if (str.startsWith('<!--', i)) {
      const end = str.indexOf('-->', i + 4);
      if (end === -1) break;
      i = end + 3;
    } else if (str.startsWith('${', i)) {
      const start = i;
      let depth = 1;
      i += 2;
      while (i < str.length && depth > 0) {
        if (str[i] === '{') depth++;
        else if (str[i] === '}') depth--;
        i++;
      }
      if (hiddenSpanDepth === 0) out += str.slice(start, i);
    } else if (str[i] === '<') {
      const end = str.indexOf('>', i + 1);
      if (end === -1) break;
      const tag = str.slice(i + 1, end);
      if (/^span\b/i.test(tag) && !tag.trim().endsWith('/')) {
        if (hiddenSpanDepth > 0 || isHiddenSpanTag(tag)) {
          hiddenSpanDepth++;
        }
      } else if (hiddenSpanDepth > 0 && /^\/span\b/i.test(tag.trim())) {
        hiddenSpanDepth--;
      }
      i = end + 1;
    } else {
      if (hiddenSpanDepth === 0) out += str[i];
      i++;
    }
  }
  return out;
}

function findButtonElements(content) {
  const buttons = [];
  let pos = 0;
  while (pos < content.length) {
    const start = content.indexOf('<button', pos);
    if (start === -1) break;
    const nextCh = content[start + 7];
    if (nextCh && !/[\s>]/.test(nextCh)) {
      pos = start + 7;
      continue;
    }
    let i = start + 7;
    let inQuote = null;
    while (i < content.length) {
      const ch = content[i];
      if (inQuote) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === inQuote) inQuote = null;
        i++;
      } else if (content.startsWith('${', i)) {
        let depth = 1;
        i += 2;
        while (i < content.length && depth > 0) {
          if (content[i] === '{') depth++;
          else if (content[i] === '}') depth--;
          i++;
        }
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
        i++;
      } else if (ch === '>') {
        break;
      } else {
        i++;
      }
    }
    if (i >= content.length) break;
    const attrs = content.slice(start + 7, i);
    const closeIdx = content.indexOf('</button>', i + 1);
    if (closeIdx === -1) break;
    const body = content.slice(i + 1, closeIdx);
    const line = content.slice(0, start).split('\n').length;
    buttons.push({ attrs, body, line });
    pos = closeIdx + 9;
  }
  return buttons;
}

const GLYPH_ENTITIES = {
  '&times;': '×',
  '&lsaquo;': '‹',
  '&rsaquo;': '›',
  '&laquo;': '«',
  '&raquo;': '»',
  '&larr;': '←',
  '&rarr;': '→',
  '&uarr;': '↑',
  '&darr;': '↓',
  '&ndash;': '–',
  '&mdash;': '—',
  '&hellip;': '…',
  '&bull;': '•',
  '&minus;': '−',
  '&plus;': '+'
};

function decodeGlyphEntities(str) {
  return str
    .replace(/&(?:times|lsaquo|rsaquo|laquo|raquo|larr|rarr|uarr|darr|ndash|mdash|hellip|bull|minus|plus);/gi, (m) => GLYPH_ENTITIES[m.toLowerCase()] ?? m)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function isBareSymbolOrPunctuation(text) {
  if (!text || text.includes('${')) return false;
  const decoded = decodeGlyphEntities(text).trim();
  if (!decoded) return false;
  if (/[\p{L}\p{N}]/u.test(decoded)) return false;
  if (/\p{Extended_Pictographic}/u.test(decoded)) return false;
  return /^[\p{P}\p{S}\s]+$/u.test(decoded);
}

function hasResponsiveHiddenSpan(body) {
  const spanRe = /<span\b([^>]*)>/gi;
  let m;
  while ((m = spanRe.exec(body)) !== null) {
    if (isHiddenSpanTag(`span${m[1]}`) && !m[1].includes('material-symbols-outlined') && !/\baria-hidden\s*=\s*["']true["']/i.test(m[1])) {
      return true;
    }
  }
  return false;
}

function findUnlabeledButtonViolations(content, filePath = '<inline>') {
  const offenders = [];
  for (const { attrs, body, line } of findButtonElements(content)) {
    const hasAccessibleName =
      /\baria-label\s*=\s*(?:"[^"\s][^"]*"|'[^'\s][^']*')/.test(attrs) ||
      /\baria-labelledby\s*=\s*(?:"[^"\s][^"]*"|'[^'\s][^']*')/.test(attrs);
    if (hasAccessibleName) continue;

    const hasImgAlt = /<img\b[^>]*\balt\s*=\s*(?:"[^"\s][^"]*"|'[^'\s][^']*')/i.test(body);
    if (hasImgAlt) continue;

    const stripped = stripHtmlMarkup(stripRenderIconCalls(body)).trim();
    const hasIcon = body.includes('renderIcon(') || body.includes('material-symbols-outlined');

    if (stripped === '' && (hasIcon || hasResponsiveHiddenSpan(body))) {
      offenders.push(`${filePath}:${line} (missing always-visible text or aria-label)`);
    } else if (isBareSymbolOrPunctuation(stripped)) {
      offenders.push(`${filePath}:${line} (bare symbol/punctuation "${stripped}" without aria-label)`);
    }
  }
  return offenders;
}

await test('renderIcon generates aria-hidden="true" spans and supports className, filled, style, id, and safeIconName', () => {
  const basic = renderIcon('swords');
  assert.equal(basic, '<span class="material-symbols-outlined" aria-hidden="true">swords</span>');

  const styled = renderIcon('star', {
    id: 'hero-star',
    className: 'text-2xl text-primary',
    filled: true,
    style: 'font-size: 24px;'
  });
  assert.ok(styled.includes('id="hero-star"'), styled);
  assert.ok(styled.includes('class="material-symbols-outlined text-2xl text-primary"'), styled);
  assert.ok(styled.includes('aria-hidden="true"'), styled);
  assert.ok(styled.includes('FILL') && styled.includes('font-size: 24px;'), styled);
  assert.ok(styled.endsWith('>star</span>'), styled);

  const unfilled = renderIcon('map', { filled: false });
  assert.ok(unfilled.includes('&#39;FILL&#39; 0;'), unfilled);

  const safe = renderIcon('totally_fake_glyph', { safe: true, fallback: 'shield' });
  assert.equal(safe, '<span class="material-symbols-outlined" aria-hidden="true">shield</span>');

  const escaped = renderIcon('<img src=x onerror=1>', { className: '" onclick="x', id: 'a"b' });
  assert.ok(!escaped.includes('<img'), escaped);
  assert.ok(!escaped.includes('" onclick="'), escaped);
  assert.ok(escaped.includes('&lt;img'), escaped);
});

await test('createIconElement builds a DOM span with material-symbols-outlined and aria-hidden="true"', () => {
  const el = createIconElement('volume_up', { className: 'text-lg', filled: true, id: 'audio-ico' });
  assert.equal(el.tagName.toLowerCase(), 'span');
  assert.equal(el.className, 'material-symbols-outlined text-lg');
  assert.equal(el.getAttribute('aria-hidden'), 'true');
  assert.equal(el.id, 'audio-ico');
  assert.equal(el.textContent, 'volume_up');

  const safeEl = createIconElement('not_an_icon', { safe: true, fallback: 'stars' });
  assert.equal(safeEl.textContent, 'stars');
});

await test('renderIconButton requires a non-empty aria-label and embeds a hidden icon span', () => {
  assert.throws(() => renderIconButton({ icon: 'close' }), /non-empty accessible label/);
  assert.throws(() => renderIconButton({ icon: 'close', label: '   ' }), /non-empty accessible label/);

  const html = renderIconButton({
    icon: 'close',
    label: 'Close Gate',
    id: 'parent-modal-close',
    className: 'w-11 h-11',
    title: 'Close Gate',
    attrs: { 'data-action': 'dismiss"now', disabled: false, 'data-flag': true },
    iconClass: 'text-xl'
  });
  assert.ok(html.startsWith('<button type="button"'), html);
  assert.ok(html.includes('id="parent-modal-close"'), html);
  assert.ok(html.includes('aria-label="Close Gate"'), html);
  assert.ok(html.includes('title="Close Gate"'), html);
  assert.ok(html.includes('data-action="dismiss&quot;now"'), html);
  assert.ok(html.includes('data-flag'), html);
  assert.ok(!html.includes('disabled'), html);
  assert.ok(html.includes('<span class="material-symbols-outlined text-xl" aria-hidden="true">close</span>'), html);
});

await test('no material-symbols-outlined span in src/ omits aria-hidden="true" or bypasses src/utils/icon.js', () => {
  const offenders = [];
  const rawSpanRe = /<span\b([^>]*material-symbols-outlined[^>]*)>/g;
  const domSpanRe = /el\(\s*['"]span['"]\s*,\s*['"][^'"]*material-symbols-outlined/;

  for (const file of walkJs('src')) {
    if (file.replace(/\\/g, '/').endsWith('src/utils/icon.js')) continue;
    const content = readFileSync(file, 'utf8');

    let m;
    while ((m = rawSpanRe.exec(content)) !== null) {
      const line = content.slice(0, m.index).split('\n').length;
      const hasHidden = /\baria-hidden\s*=\s*["']true["']/.test(m[1]);
      offenders.push(`${file}:${line} (${hasHidden ? 'raw span bypasses src/utils/icon.js' : 'missing aria-hidden="true"'})`);
    }

    const domMatch = content.match(domSpanRe);
    if (domMatch) {
      const line = content.slice(0, domMatch.index).split('\n').length;
      offenders.push(`${file}:${line} (DOM icon span bypasses createIconElement)`);
    }
  }

  assert.deepEqual(offenders, [], `Found unhidden or raw Material Symbols spans:\n${offenders.join('\n')}`);
});

await test('every icon-only, responsive-hidden-label, or bare-glyph <button> in src/ has aria-label or aria-labelledby', () => {
  const offenders = [];

  for (const file of walkJs('src')) {
    if (file.replace(/\\/g, '/').endsWith('src/utils/icon.js')) continue;
    const content = readFileSync(file, 'utf8');
    offenders.push(...findUnlabeledButtonViolations(content, file));
  }

  assert.deepEqual(offenders, [], `Unlabeled <button> elements missing aria-label/aria-labelledby:\n${offenders.join('\n')}`);
});

await test('static <button> scanner flags responsive-hidden labels and bare glyphs while avoiding false positives', () => {
  assert.equal(
    findUnlabeledButtonViolations(
      '<button type="submit">${renderIcon("send")}<span class="hidden sm:inline">Ask AI</span></button>'
    ).length,
    1,
    'must flag icon button whose only text is hidden sm:inline without aria-label'
  );
  assert.equal(
    findUnlabeledButtonViolations(
      '<button type="button">${renderIcon("close")}<span class="hidden md:inline">Close</span></button>'
    ).length,
    1,
    'must flag icon button whose only text is hidden md:inline without aria-label'
  );
  assert.equal(
    findUnlabeledButtonViolations('<button class="text-xs">✕</button>').length,
    1,
    'must flag bare ✕ glyph button without aria-label'
  );
  assert.equal(
    findUnlabeledButtonViolations('<button ${idx >= len - 1 ? "disabled" : ""}>›</button>').length,
    1,
    'must flag bare › glyph button even when opening tag contains >= inside a template expression'
  );
  assert.equal(
    findUnlabeledButtonViolations(
      '<button type="submit" aria-label="Ask AI">${renderIcon("send")}<span class="hidden sm:inline">Ask AI</span></button>'
    ).length,
    0,
    'must allow responsive-hidden label button with aria-label'
  );
  assert.equal(
    findUnlabeledButtonViolations(
      '<button type="button"><span class="sm:hidden">Skip</span><span class="hidden sm:inline">Skip for now</span></button>'
    ).length,
    0,
    'must allow button with mobile-visible sm:hidden fallback span'
  );
  assert.equal(
    findUnlabeledButtonViolations('<button type="button">${dynamicLabel}</button>').length,
    0,
    'must not false-positive on dynamic template interpolation'
  );
  assert.equal(
    findUnlabeledButtonViolations('<button type="button">A</button><button type="button">7</button>').length,
    0,
    'must not false-positive on single-character letter or digit phonics/math buttons'
  );
});

await test('renderIconButton escapes attribute values and refuses raw attribute strings, bad names and inline handlers', () => {
  assert.throws(() => renderIconButton({ icon: 'close', label: 'Close', attrs: 'onclick="alert(1)"' }), /must be an object/);
  assert.throws(() => renderIconButton({ icon: 'close', label: 'Close', attrs: { 'x" onclick="alert(1)': 'y' } }), /invalid attribute name/);
  assert.throws(() => renderIconButton({ icon: 'close', label: 'Close', attrs: { onclick: 'alert(1)' } }), /invalid attribute name/);
  const html = renderIconButton({ icon: 'delete', label: 'Delete task: <b>"Bed"</b>', attrs: { 'data-id': 'a"><img src=x>' } });
  assert.ok(html.includes('aria-label="Delete task: &lt;b&gt;&quot;Bed&quot;&lt;/b&gt;"'), html);
  assert.ok(html.includes('data-id="a&quot;&gt;&lt;img src=x&gt;"'), html);
  assert.ok(!html.includes('<img'), html);
});

await test('the material-symbols-outlined class is only applied through src/utils/icon.js (any element, any API)', () => {
  // A leading "." is a CSS selector (querySelector('.material-symbols-outlined')), which is fine.
  const offenders = [];
  for (const file of [...walkJs('src'), 'index.html']) {
    if (isIconHelper(file)) continue;
    const content = readFileSync(file, 'utf8');
    for (const m of content.matchAll(/material-symbols-outlined/g)) {
      if (content[m.index - 1] === '.') continue;
      offenders.push(`${file}:${content.slice(0, m.index).split('\n').length}`);
    }
  }
  assert.deepEqual(offenders, [], `Use renderIcon()/createIconElement() instead of the raw icon class:\n${offenders.join('\n')}`);
});

await test('every static icon name passed to the icon helpers is in the downloaded icon subset', () => {
  const known = new Set(MATERIAL_ICON_NAMES);
  const offenders = [];
  for (const file of walkJs('src')) {
    if (isIconHelper(file)) continue;
    const content = readFileSync(file, 'utf8');
    for (const m of content.matchAll(/\b(renderIcon|createIconElement|renderIconButton)\s*\(/g)) {
      const args = callArgs(content, m.index + m[0].length);
      const expr = m[1] === 'renderIconButton'
        ? (args.match(/\bicon:\s*([\s\S]*?)(?:,\s*[A-Za-z]+\s*:|\s*\}\s*$)/) || [])[1] || ''
        : firstArgument(args);
      for (const name of quotedIconNames(expr)) {
        if (!known.has(name)) offenders.push(`${file}:${content.slice(0, m.index).split('\n').length} "${name}"`);
      }
    }
  }
  assert.deepEqual(offenders, [], `Icon names missing from src/data/materialIconSubset.js (they would show as text; fix the name or run scripts/build-icon-subset.mjs):\n${offenders.join('\n')}`);
});

await test('icon-only buttons for list items name the item they act on', () => {
  // A button carrying per-item data-* attributes is one of many identical icons in a list, so
  // "Delete Task" x 10 is not enough: the label must interpolate the item (e.g. its title).
  const offenders = [];
  for (const file of walkJs('src')) {
    if (isIconHelper(file)) continue;
    const content = readFileSync(file, 'utf8');
    for (const m of content.matchAll(/\brenderIconButton\s*\(/g)) {
      const args = callArgs(content, m.index + m[0].length);
      if (!/\battrs:\s*\{[^}]*['"]data-/.test(args)) continue;
      const label = (args.match(/\blabel:\s*(`[^`]*`|'[^']*'|"[^"]*")/) || [])[1] || '';
      if (!(label.startsWith('`') && label.includes('${'))) {
        offenders.push(`${file}:${content.slice(0, m.index).split('\n').length} label ${label || '(not a literal)'}`);
      }
    }
  }
  assert.deepEqual(offenders, [], `List-item icon buttons need item-specific labels:\n${offenders.join('\n')}`);
});

await test('stripHtmlMarkup removes icon spans, HTML comments, tags, and malformed markup without leaving comment or tag starts', () => {
  assert.equal(stripHtmlMarkup('<span class="material-symbols-outlined">close</span>').trim(), '');
  assert.equal(stripHtmlMarkup('<!-- comment --> <span class="label">Save</span>').trim(), 'Save');
  assert.ok(!stripHtmlMarkup('<!<!---->-- foo -->').includes('<!--'));
  assert.ok(!stripHtmlMarkup('<script ').includes('<script'));
  assert.ok(!stripHtmlMarkup('<scr<script>ipt>').includes('<script'));
});

if (failures) {
  console.error(`\n❌ ${failures} icon accessibility check(s) failed`);
  process.exit(1);
}
console.log('\n✅ Icon accessibility checks passed');
process.exit(0);
