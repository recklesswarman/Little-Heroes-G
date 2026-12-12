import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { renderFormField, renderAccessibleImage } from '../src/utils/formFieldHelpers.js';

console.log('🧪 Running formFieldHelpers unit tests and static accessibility scan...');

// 1. Unit tests for renderFormField
{
  const html = renderFormField({
    id: 'hero-name',
    label: 'Hero Name',
    labelClass: 'text-xs font-bold',
    wrapperClass: 'flex flex-col gap-1',
    controlHtml: '<input id="hero-name" type="text" />'
  });
  assert.equal(
    html,
    '<div class="flex flex-col gap-1"><label for="hero-name" class="text-xs font-bold">Hero Name</label><input id="hero-name" type="text" /></div>',
    'renderFormField should emit wrapper div, explicit <label for>, and controlHtml'
  );
}

{
  // srOnlyLabel adds sr-only class
  const html = renderFormField({
    id: 'pin-code',
    label: 'Parent PIN',
    srOnlyLabel: true,
    wrapperClass: null,
    controlHtml: '<input id="pin-code" type="password" />'
  });
  assert.equal(
    html,
    '<label for="pin-code" class="sr-only">Parent PIN</label><input id="pin-code" type="password" />',
    'renderFormField with srOnlyLabel and wrapperClass: null should omit wrapper div and add sr-only'
  );
}

{
  // Default wrapper div when wrapperClass is omitted
  const html = renderFormField({
    id: 'reward-title',
    label: 'Reward Title',
    controlHtml: '<input id="reward-title" type="text" />'
  });
  assert.equal(
    html,
    '<div><label for="reward-title">Reward Title</label><input id="reward-title" type="text" /></div>',
    'renderFormField should default to bare <div> wrapper'
  );
}

{
  // XSS escaping for label, id, labelClass, wrapperClass
  const html = renderFormField({
    id: 'x"><script>alert(1)</script>',
    label: '<img src=x onerror=alert(1)> & "quotes"',
    labelClass: 'a" onmouseover="alert(1)',
    wrapperClass: 'b" onclick="alert(1)',
    controlHtml: '<input id="safe" />'
  });
  assert.ok(!html.includes('<script>'), 'id XSS must be escaped');
  assert.ok(!html.includes('<img src=x'), 'label XSS must be escaped');
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;quotes&quot;'), 'label entities should be escaped');
  assert.ok(html.includes('class="a&quot; onmouseover=&quot;alert(1)"'), 'labelClass quotes should be escaped');
  assert.ok(html.includes('class="b&quot; onclick=&quot;alert(1)"'), 'wrapperClass quotes should be escaped');
}

{
  // Guards against missing/empty id or label
  assert.throws(() => renderFormField({ id: '', label: 'Name' }), /non-empty id/);
  assert.throws(() => renderFormField({ id: '   ', label: 'Name' }), /non-empty id/);
  assert.throws(() => renderFormField({ id: 'foo', label: '' }), /non-empty label/);
  assert.throws(() => renderFormField({ id: 'foo', label: '   ' }), /non-empty label/);
  assert.throws(() => renderFormField(), /non-empty id/);
}

// 2. Unit tests for renderAccessibleImage
{
  // Decorative image emits alt="" and no title attribute (WCAG H67)
  const html = renderAccessibleImage({
    src: '/assets/pet.png',
    decorative: true,
    className: 'w-8 h-8 rounded-full'
  });
  assert.equal(
    html,
    '<img src="/assets/pet.png" alt="" class="w-8 h-8 rounded-full" />',
    'decorative image should emit alt="" with no title'
  );
  assert.ok(!/\btitle\s*=/.test(html), 'decorative image must not include a title attribute');
}

{
  // Informative image emits escaped alt (WCAG H37) and optional id
  const html = renderAccessibleImage({
    id: 'avatar-preview',
    src: 'https://example.com/a.png',
    alt: 'Leo\'s "Super" <Hero> avatar',
    className: 'w-full h-full object-cover'
  });
  assert.equal(
    html,
    '<img id="avatar-preview" src="https://example.com/a.png" alt="Leo&#39;s &quot;Super&quot; &lt;Hero&gt; avatar" class="w-full h-full object-cover" />',
    'informative image should emit escaped alt and id'
  );
}

{
  // Unsafe URLs are sanitized through safeImageUrl with fallbackSrc
  const html = renderAccessibleImage({
    src: 'javascript:alert(1)',
    fallbackSrc: '/assets/fallback.png',
    alt: 'Fallback avatar'
  });
  assert.ok(html.includes('src="/assets/fallback.png"'), 'unsafe src should fall back to fallbackSrc');
  assert.ok(!html.includes('javascript:'), 'javascript: URL must never appear in output');
}

{
  // Guard against missing/empty alt when decorative is false
  assert.throws(
    () => renderAccessibleImage({ src: '/assets/a.png', decorative: false, alt: '' }),
    /non-empty alt/
  );
  assert.throws(
    () => renderAccessibleImage({ src: '/assets/a.png' }),
    /non-empty alt/
  );
}

console.log('✅ Unit tests for renderFormField and renderAccessibleImage passed.');

// 3. Static accessibility regression scan across src/views/ and src/components/
const scanDirs = ['src/views', 'src/components'];
const files = [];
for (const dir of scanDirs) {
  for (const entry of fs.readdirSync(dir)) {
    if (entry.endsWith('.js')) {
      files.push(path.join(dir, entry));
    }
  }
}

const imgViolations = [];
const controlViolations = [];

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');

  // Check raw <img> tags for alt attribute
  for (const m of src.matchAll(/<img\b[\s\S]*?>/gi)) {
    if (!/\balt\s*=/.test(m[0])) {
      const line = src.slice(0, m.index).split('\n').length;
      imgViolations.push(`${file}:L${line}: ${m[0].replace(/\s+/g, ' ').slice(0, 100)}`);
    }
  }

  // Check visible <input>, <select>, <textarea> controls for an accessible name
  for (const m of src.matchAll(/<(input|select|textarea)\b[\s\S]*?>/gi)) {
    const tag = m[0];
    if (/\btype\s*=\s*["'](hidden|submit|button|reset|image)["']/i.test(tag)) continue;
    if (/\baria-label\s*=|\baria-labelledby\s*=|\btitle\s*=/i.test(tag)) continue;

    const idMatch = tag.match(/\bid\s*=\s*["']([^"']+)["']/i);
    const id = idMatch ? idMatch[1] : null;

    let hasForLabel = false;
    if (id) {
      const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      hasForLabel = new RegExp(`<label\\b[^>]*\\bfor\\s*=\\s*["']${escapedId}["']`, 'i').test(src);
    }

    // Check if inside a wrapping <label>...</label>
    const before = src.slice(Math.max(0, m.index - 500), m.index);
    const lastOpenLabel = before.lastIndexOf('<label');
    const lastCloseLabel = before.lastIndexOf('</label');
    const wrappedInLabel = lastOpenLabel !== -1 && lastOpenLabel > lastCloseLabel;

    // Check if rendered via renderFormField({ id: ..., controlHtml: ... })
    let viaRenderFormField = false;
    const recentBefore = src.slice(Math.max(0, m.index - 600), m.index);
    if (/renderFormField\s*\(\s*\{[\s\S]*controlHtml\s*:/.test(recentBefore)) {
      viaRenderFormField = true;
    } else if (id === '${escapeHtml(id)}' && /renderFormField\s*\(/.test(src)) {
      // Dynamic helper like select(id, ...) passed into renderFormField in StoryControlsPanel.js
      viaRenderFormField = true;
    }

    if (!hasForLabel && !wrappedInLabel && !viaRenderFormField) {
      const line = src.slice(0, m.index).split('\n').length;
      controlViolations.push(`${file}:L${line} [${m[1]} ${id || 'no-id'}]: ${tag.replace(/\s+/g, ' ').slice(0, 100)}`);
    }
  }
}

assert.equal(
  imgViolations.length,
  0,
  `Found <img> elements without alt attribute:\n${imgViolations.join('\n')}`
);
assert.equal(
  controlViolations.length,
  0,
  `Found unlabeled form controls:\n${controlViolations.join('\n')}`
);

// Kid profile fields are cloud-synced household data: every value attribute must be escaped.
const portalSrc = fs.readFileSync(path.join(process.cwd(), 'src/views/ParentPortalView.js'), 'utf8');
for (const id of ['edit-kid-name', 'edit-kid-role']) {
  assert.match(portalSrc, new RegExp(`id="${id}" value="\\$\\{escapeHtml\\(`), `${id} value must go through escapeHtml`);
}

// Household member names and device names are set by other people in the household.
assert.ok(!/truncate">\$\{p\.displayName \|\| 'Parent Admin'\}/.test(portalSrc), 'parent displayName must be escaped');
assert.ok(!/(truncate">|data-device-name=")\$\{devName\}/.test(portalSrc), 'device names must be escaped in markup and attributes');

// AI parent-insight text comes from a model fed child names and interests: it must be escaped.
for (const field of ['executiveSummary']) {
  assert.match(portalSrc, new RegExp(`escapeHtml\\(activeParentInsights\\.${field}`), `${field} must go through escapeHtml`);
}
assert.ok(/<span>\$\{escapeHtml\(p\)\}<\/span>/.test(portalSrc) && /<span>\$\{escapeHtml\(t\)\}<\/span>/.test(portalSrc), 'praiseHighlights and parentTips items must go through escapeHtml');

console.log(`✅ Static accessibility scan passed across ${files.length} files (0 missing-alt imgs, 0 unlabeled controls).`);
