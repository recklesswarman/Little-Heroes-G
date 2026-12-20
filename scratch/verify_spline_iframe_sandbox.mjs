import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { safeSplineEmbedUrl } from '../src/utils/safeSplineUrl.js';
import { store } from '../src/state/store.js';
import { renderGiftCrateModal } from '../src/components/GiftCrateModal.js';

console.log('🧪 Verifying Spline iframe URL allowlist, sandboxing, and cloud hydration sanitization...\n');

// 1. Unit tests for safeSplineEmbedUrl
{
  const validCatalogUrls = [
    'https://my.spline.design/nexbotrobotcharacterconcept-0e5a939f4d436155949d012435df1782/',
    'https://my.spline.design/interactivecubes-9975b36711585efad636c28bf16dbd7d/',
    '  https://MY.SPLINE.DESIGN/custom-scene-123/  '
  ];

  assert.equal(
    safeSplineEmbedUrl(validCatalogUrls[0]),
    'https://my.spline.design/nexbotrobotcharacterconcept-0e5a939f4d436155949d012435df1782/',
    'Allows catalog my.spline.design embed URL'
  );
  assert.equal(
    safeSplineEmbedUrl(validCatalogUrls[1]),
    'https://my.spline.design/interactivecubes-9975b36711585efad636c28bf16dbd7d/',
    'Allows second catalog my.spline.design embed URL'
  );
  assert.equal(
    safeSplineEmbedUrl(validCatalogUrls[2]),
    'https://my.spline.design/custom-scene-123/',
    'Normalizes whitespace and hostname casing for my.spline.design'
  );

  const rejectedUrls = [
    // Non-allowlisted HTTPS hosts
    'https://example.invalid/payload.html',
    'https://evil.example/scene/',
    'https://my.spline.design.evil.example/scene/',
    'https://evil.example/?next=https://my.spline.design/scene/',
    // Binary scene.splinecode URLs (not HTML iframe embeds)
    'https://prod.spline.design/J3y4v4k5l6m7n8o9/scene.splinecode',
    // Non-HTTPS schemes
    'http://my.spline.design/scene/',
    'javascript:alert(1)',
    'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
    'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIi8+',
    'data:text/html,<script>alert(1)</script>',
    'blob:https://my.spline.design/00000000-0000-0000-0000-000000000000',
    'blob:https://example.invalid/fake-object-url',
    // Embedded credentials
    'https://user:pass@my.spline.design/scene/',
    'https://user@my.spline.design/scene/',
    // Non-default port
    'https://my.spline.design:8443/scene/',
    // Relative & protocol-relative paths
    '/scene/embed.html',
    'scene/embed.html',
    '//my.spline.design/scene/',
    // Empty / non-string
    '',
    '   ',
    null,
    undefined,
    12345,
    { href: 'https://my.spline.design/scene/' }
  ];

  for (const candidate of rejectedUrls) {
    assert.equal(
      safeSplineEmbedUrl(candidate),
      '',
      `Expected safeSplineEmbedUrl to reject: ${String(candidate)}`
    );
  }
  console.log('  ✅ 1. safeSplineEmbedUrl accepts only credential-free HTTPS my.spline.design URLs');
}

// 2. Cloud hydration sanitization + GiftCrateModal rendering proof
{
  const heroId = store.state.selectedHero?.id || 'hero_1';
  store.state.activeView = 'dashboard';

  const allowlistedUrl = 'https://my.spline.design/nexbotrobotcharacterconcept-0e5a939f4d436155949d012435df1782/';
  const crates = [
    {
      id: 'crate_allowlisted_spline',
      targetChildProfile: 'all',
      unboxed: false,
      openedByHeroIds: [],
      category: 'gear',
      item: {
        id: 'item_allowlisted_spline',
        name: 'Cyber Visor "Deluxe" <3D>',
        category: 'gear',
        splineUrl: allowlistedUrl,
        emoji: '🥽'
      }
    },
    {
      id: 'crate_evil_https_with_img',
      targetChildProfile: 'all',
      unboxed: false,
      openedByHeroIds: [],
      category: 'gear',
      item: {
        id: 'item_evil_https_with_img',
        name: 'Injected HTTPS Crate',
        category: 'gear',
        splineUrl: 'https://example.invalid/exploit.html',
        image: 'https://example.invalid/safe-fallback.png',
        emoji: '🛡️'
      }
    },
    {
      id: 'crate_svg_data_url',
      targetChildProfile: 'all',
      unboxed: false,
      openedByHeroIds: [],
      category: 'toy',
      item: {
        id: 'item_svg_data_url',
        name: 'Injected SVG Data URL Crate',
        category: 'toy',
        splineUrl: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
        emoji: '🎾'
      }
    },
    {
      id: 'crate_blob_url',
      targetChildProfile: 'all',
      unboxed: false,
      openedByHeroIds: [],
      category: 'furniture',
      item: {
        id: 'item_blob_url',
        name: 'Injected Blob URL Crate',
        category: 'furniture',
        splineUrl: 'blob:https://example.invalid/1234-5678',
        emoji: '🛋️'
      }
    },
    {
      id: 'crate_prod_splinecode',
      targetChildProfile: 'all',
      unboxed: false,
      openedByHeroIds: [],
      category: 'gear',
      item: {
        id: 'item_prod_splinecode',
        name: 'Preset Binary Splinecode',
        category: 'gear',
        splineUrl: 'https://prod.spline.design/J3y4v4k5l6m7n8o9/scene.splinecode',
        emoji: '⚔️'
      }
    }
  ];

  store.hydrateFromCloud({
    pendingGiftCrates: crates,
    stateSnapshot: { pendingGiftCrates: crates }
  });

  // Verify hydration dropped invalid splineUrl values from client state
  const hydratedById = new Map(store.state.pendingGiftCrates.map((c) => [c.id, c]));
  assert.equal(
    hydratedById.get('crate_allowlisted_spline')?.item?.splineUrl,
    allowlistedUrl,
    'hydrateFromCloud preserves allowlisted my.spline.design URL'
  );
  for (const blockedId of ['crate_evil_https_with_img', 'crate_svg_data_url', 'crate_blob_url', 'crate_prod_splinecode']) {
    assert.equal(
      hydratedById.get(blockedId)?.item?.splineUrl,
      undefined,
      `hydrateFromCloud strips non-allowlisted splineUrl from ${blockedId}`
    );
  }
  console.log('  ✅ 2. store.hydrateFromCloud strips non-allowlisted splineUrl values at the sync boundary');

  // Verify rendered HTML for each hydrated crate after opening
  for (const tc of crates) {
    store.state.activeUnboxingCrateId = tc.id;
    store.openGiftCrate(tc.id, heroId);
    const html = renderGiftCrateModal();
    const hasIframe = html.toLowerCase().includes('<iframe');

    if (tc.id === 'crate_allowlisted_spline') {
      assert.ok(hasIframe, 'Allowlisted my.spline.design crate renders an <iframe>');
      const iframeStart = html.toLowerCase().indexOf('<iframe');
      const iframeEnd = html.indexOf('>', iframeStart);
      const iframeTag = html.slice(iframeStart, iframeEnd + 1);
      assert.ok(
        iframeTag.includes(`src="${allowlistedUrl}"`),
        'Allowlisted <iframe> uses exact allowlisted src'
      );
      assert.ok(
        iframeTag.includes('sandbox="allow-scripts"'),
        'Allowlisted <iframe> enforces sandbox="allow-scripts"'
      );
      assert.ok(
        !iframeTag.includes('allow-same-origin') && !iframeTag.includes('allow-top-navigation'),
        'Allowlisted <iframe> must not enable allow-same-origin or allow-top-navigation'
      );
      assert.ok(
        iframeTag.includes('referrerpolicy="no-referrer"'),
        'Allowlisted <iframe> enforces referrerpolicy="no-referrer"'
      );
      assert.ok(
        iframeTag.includes('title="Cyber Visor &quot;Deluxe&quot; &lt;3D&gt; 3D Preview"'),
        'Allowlisted <iframe> includes descriptive escaped title attribute'
      );
    } else {
      assert.equal(hasIframe, false, `Blocked crate ${tc.id} must NOT emit an <iframe>`);
      if (tc.id === 'crate_evil_https_with_img') {
        assert.ok(
          html.includes('<img src="https://example.invalid/safe-fallback.png"'),
          'Blocked splineUrl with image falls back to <img>'
        );
      } else {
        assert.ok(
          html.includes(tc.item.emoji),
          `Blocked splineUrl without image falls back to emoji for ${tc.id}`
        );
      }
    }
  }
  console.log('  ✅ 3. Hydrated crates render sandboxed <iframe> for allowlisted URLs and safe fallback otherwise');
}

// 3. Defense in depth: renderGiftCrateModal blocks untrusted splineUrl even if injected directly into store.state
{
  const heroId = store.state.selectedHero?.id || 'hero_1';
  const directInjectedCases = [
    { id: 'direct_https', splineUrl: 'https://example.invalid/pwn.html', emoji: '🚨' },
    { id: 'direct_svg', splineUrl: 'data:image/svg+xml,<svg onload="alert(1)"/>', emoji: '🧪' },
    { id: 'direct_blob', splineUrl: 'blob:https://example.invalid/direct', emoji: '🫧' },
    { id: 'direct_creds', splineUrl: 'https://user:pass@my.spline.design/scene/', emoji: '🔑' }
  ];

  for (const tc of directInjectedCases) {
    store.state.pendingGiftCrates = [{
      id: tc.id,
      targetChildProfile: 'all',
      unboxed: true,
      openedByHeroIds: [heroId],
      category: 'gear',
      item: {
        name: 'Direct Injected Crate',
        category: 'gear',
        splineUrl: tc.splineUrl,
        emoji: tc.emoji
      }
    }];
    store.state.activeUnboxingCrateId = tc.id;
    const html = renderGiftCrateModal();
    assert.equal(
      html.toLowerCase().includes('<iframe'),
      false,
      `renderGiftCrateModal directly blocks ${tc.id} without emitting <iframe>`
    );
    assert.ok(html.includes(tc.emoji), `renderGiftCrateModal falls back to emoji for ${tc.id}`);
  }
  console.log('  ✅ 4. renderGiftCrateModal directly blocks untrusted splineUrl values (defense in depth)');
}

// 4. Top-level cloudData.pendingGiftCrates (without stateSnapshot) is also sanitized
{
  store.hydrateFromCloud({
    pendingGiftCrates: [{
      id: 'crate_top_level_only',
      targetChildProfile: 'all',
      unboxed: false,
      openedByHeroIds: [],
      category: 'gear',
      item: {
        name: 'Top-Level Only Crate',
        splineUrl: 'https://example.invalid/top-level.html',
        emoji: '🎁'
      }
    }]
  });
  const topCrate = store.state.pendingGiftCrates.find((c) => c.id === 'crate_top_level_only');
  assert.ok(topCrate, 'Top-level pendingGiftCrates crate is hydrated');
  assert.equal(topCrate.item.splineUrl, undefined, 'Top-level pendingGiftCrates splineUrl is stripped');
  console.log('  ✅ 5. Top-level cloudData.pendingGiftCrates is sanitized even without stateSnapshot');
}

console.log('\n🎉 All Spline iframe allowlist & sandbox checks passed!');
process.exit(0);
