/**
 * scratch/verify_viewport_zoom.mjs
 *
 * Regression check for WCAG 2.2 SC 1.4.4 (Resize Text) / Technique G142:
 * Ensures entry HTML documents (index.html and voice-lab.html) allow native
 * browser pinch zoom (no user-scalable=no / user-scalable=0 and no
 * maximum-scale < 2) while keeping width=device-width and initial-scale=1.0.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ ${name}\n     ${err.message}`);
    failed++;
  }
}

/**
 * Extracts the content attribute of <meta name="viewport" ...> from an HTML string.
 */
function extractViewportContent(html, fileLabel = 'HTML') {
  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metaTags) {
    const nameMatch = tag.match(/\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
    const nameVal = (nameMatch?.[1] ?? nameMatch?.[2] ?? nameMatch?.[3] ?? '').trim().toLowerCase();
    if (nameVal !== 'viewport') continue;

    const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
    const contentVal = contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3];
    assert.ok(typeof contentVal === 'string' && contentVal.trim().length > 0, `${fileLabel}: viewport meta tag is missing a non-empty content attribute`);
    return contentVal.trim();
  }
  assert.fail(`${fileLabel}: missing <meta name="viewport"> tag`);
}

/**
 * Validates a viewport meta content string against WCAG 2.2 SC 1.4.4 rules.
 */
function assertZoomFriendlyViewport(content, fileLabel = 'viewport') {
  const directives = new Map();
  for (const rawPart of content.split(/[,;]/)) {
    const part = rawPart.trim();
    if (!part) continue;
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim().toLowerCase();
    const value = part.slice(eqIdx + 1).trim().toLowerCase();
    directives.set(key, value);
  }

  assert.equal(
    directives.get('width'),
    'device-width',
    `${fileLabel}: expected width=device-width, got "${content}"`
  );
  assert.equal(
    directives.get('initial-scale'),
    '1.0',
    `${fileLabel}: expected initial-scale=1.0, got "${content}"`
  );

  const userScalable = directives.get('user-scalable');
  assert.ok(
    userScalable !== 'no' && userScalable !== '0' && userScalable !== 'false',
    `${fileLabel}: prohibits zooming via user-scalable=${userScalable} in "${content}"`
  );

  if (directives.has('maximum-scale')) {
    const rawMax = directives.get('maximum-scale');
    const maxScale = Number(rawMax);
    assert.ok(
      Number.isFinite(maxScale) && maxScale >= 2,
      `${fileLabel}: maximum-scale (${rawMax}) must be >= 2 to allow at least 200% zoom in "${content}"`
    );
  }
}

console.log('🧪 Viewport Pinch-Zoom Accessibility Verification\n');

for (const filePath of ['index.html', 'voice-lab.html']) {
  check(`${filePath} has a zoom-friendly viewport meta tag (width=device-width, initial-scale=1.0, no zoom locks)`, () => {
    assert.ok(fs.existsSync(filePath), `${filePath} does not exist`);
    const html = fs.readFileSync(filePath, 'utf8');
    const content = extractViewportContent(html, filePath);
    assertZoomFriendlyViewport(content, filePath);
  });
}

check('validator rejects user-scalable=no, user-scalable=0, and maximum-scale < 2', () => {
  const disallowed = [
    'width=device-width, initial-scale=1.0, user-scalable=no',
    'width=device-width, initial-scale=1.0, user-scalable=0',
    'width=device-width, initial-scale=1.0, maximum-scale=1.0',
    'width=device-width, initial-scale=1.0, maximum-scale=1.5',
    'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no',
    'initial-scale=1.0',
    'width=device-width'
  ];

  for (const badContent of disallowed) {
    assert.throws(
      () => assertZoomFriendlyViewport(badContent, 'synthetic'),
      `expected validator to reject "${badContent}"`
    );
  }

  assert.doesNotThrow(() =>
    assertZoomFriendlyViewport('width=device-width, initial-scale=1.0', 'synthetic')
  );
  assert.doesNotThrow(() =>
    assertZoomFriendlyViewport('width=device-width, initial-scale=1.0, maximum-scale=2.0', 'synthetic')
  );
});

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
if (failed > 0) {
  process.exit(1);
}
