// Icon accessibility guard: ensures all Material Symbols icons are hidden from screen readers
// (WCAG 2.2 SC 1.1.1 / Failure F38) via src/utils/icon.js and all icon-only buttons expose
// programmatic accessible names (WCAG 2.2 SC 4.1.2 / Failure F68).
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderIcon, createIconElement, renderIconButton } from '../src/utils/icon.js';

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

function stripHtmlMarkup(str) {
  let out = '';
  let i = 0;
  let inIconSpan = false;
  while (i < str.length) {
    if (str.startsWith('<!--', i)) {
      const end = str.indexOf('-->', i + 4);
      if (end === -1) break;
      i = end + 3;
    } else if (str[i] === '<') {
      const end = str.indexOf('>', i + 1);
      if (end === -1) break;
      const tag = str.slice(i + 1, end);
      if (/^span\b/i.test(tag) && tag.includes('material-symbols-outlined')) {
        inIconSpan = true;
      } else if (inIconSpan && /^\/span\b/i.test(tag.trim())) {
        inIconSpan = false;
      }
      i = end + 1;
    } else {
      if (!inIconSpan) out += str[i];
      i++;
    }
  }
  return out;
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

await test('every icon-only <button> in src/ has aria-label or aria-labelledby', () => {
  const offenders = [];
  const btnRe = /<button\b([^>]*)>([\s\S]*?)<\/button>/g;

  for (const file of walkJs('src')) {
    if (file.replace(/\\/g, '/').endsWith('src/utils/icon.js')) continue;
    const content = readFileSync(file, 'utf8');

    let m;
    while ((m = btnRe.exec(content)) !== null) {
      const attrs = m[1];
      const body = m[2];
      const hasIcon = body.includes('renderIcon(') || body.includes('material-symbols-outlined');
      if (!hasIcon) continue;

      const stripped = stripHtmlMarkup(stripRenderIconCalls(body)).trim();

      if (stripped === '') {
        const hasAccessibleName = /\baria-label\s*=/.test(attrs) || /\baria-labelledby\s*=/.test(attrs);
        if (!hasAccessibleName) {
          const line = content.slice(0, m.index).split('\n').length;
          offenders.push(`${file}:${line}`);
        }
      }
    }
  }

  assert.deepEqual(offenders, [], `Icon-only <button> elements missing aria-label/aria-labelledby:\n${offenders.join('\n')}`);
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
