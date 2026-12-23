/**
 * scratch/verify_sticky_top_offset_and_banner_flow.mjs
 *
 * Verifies WCAG 2.2 SC 2.4.11 (Focus Not Obscured) and SC 4.1.3 (Status Messages):
 * 1. observeStickyTopChrome writes header height + 16px to --lh-sticky-top-offset
 *    on document.documentElement and updates when ResizeObserver fires.
 * 2. Repeated renders disconnect previous ResizeObserver instances without leaking
 *    detached header elements.
 * 3. Degrades safely when ResizeObserver is unavailable.
 * 4. renderAppShell places Parent Mode #feedback-notice-banner in normal document flow
 *    inside #app-banner-slot below #parent-mode-header without fixed/role/aria-live.
 * 5. store.showNotice announces via #lh-live-region-polite for info/success and
 *    #lh-live-region-assertive for warning/error in parent_portal and parent_studio.
 * 6. CSS rules apply --lh-sticky-top-offset with 5rem fallback on html, :focus-visible,
 *    and .scroll-mt-sticky.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  STICKY_TOP_OFFSET_VAR,
  STICKY_TOP_CLEARANCE_PX,
  observeStickyTopChrome,
  disconnectStickyTopOffsetObserver,
  getObservedStickyHeaderForTest
} from '../src/utils/stickyChromeOffset.js';
import { renderAppShell } from '../src/components/AppShell.js';
import { renderParentTopHeader } from '../src/components/TopHeader.js';
import { renderFeedbackNoticeModal } from '../src/components/FeedbackNoticeModal.js';
import { initLiveRegions, LIVE_REGION_POLITE_ID, LIVE_REGION_ASSERTIVE_ID } from '../src/utils/liveAnnouncer.js';
import { store } from '../src/state/store.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('🧪 Running Sticky Top Offset & In-Flow Banner Verification Tests...\n');

await test('CSS rules declare --lh-sticky-top-offset with 5rem fallback on html, :focus-visible, and scroll-mt-sticky', () => {
  const indexCss = fs.readFileSync(new URL('../src/styles/index.css', import.meta.url), 'utf8');
  const themeCss = fs.readFileSync(new URL('../src/styles/theme.css', import.meta.url), 'utf8');

  assert.match(
    indexCss,
    /html\s*\{\s*scroll-padding-block-start:\s*var\(--lh-sticky-top-offset,\s*5rem\);/,
    'index.css must set scroll-padding-block-start on html using --lh-sticky-top-offset with 5rem fallback'
  );
  assert.match(
    indexCss,
    /:focus-visible,\s*\.focus-ring:focus-visible\s*\{[\s\S]*?scroll-margin-block-start:\s*var\(--lh-sticky-top-offset,\s*5rem\);/,
    'index.css must set scroll-margin-block-start on :focus-visible using --lh-sticky-top-offset with 5rem fallback'
  );
  assert.match(
    themeCss,
    /@utility scroll-mt-sticky\s*\{\s*scroll-margin-top:\s*var\(--lh-sticky-top-offset,/,
    'theme.css must define @utility scroll-mt-sticky using --lh-sticky-top-offset'
  );
});

await test('observeStickyTopChrome measures header + 16px, responds to ResizeObserver, and disconnects on re-render', () => {
  const props = new Map();
  const mockDoc = {
    documentElement: {
      style: {
        setProperty(k, v) { props.set(k, v); },
        removeProperty(k) { props.delete(k); }
      }
    }
  };

  const instances = [];
  const origResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class MockResizeObserver {
    constructor(cb) {
      this.cb = cb;
      this.observed = [];
      this.disconnected = false;
      instances.push(this);
    }
    observe(el) {
      this.observed.push(el);
    }
    disconnect() {
      this.disconnected = true;
    }
  };

  try {
    let header1Height = 112.4;
    const header1 = {
      id: 'parent-mode-header',
      isConnected: true,
      getBoundingClientRect: () => ({ height: header1Height })
    };
    const root1 = {
      querySelector: (sel) => (sel === '#parent-mode-header' ? header1 : null)
    };

    observeStickyTopChrome(root1, { targetDoc: mockDoc });
    assert.equal(
      props.get(STICKY_TOP_OFFSET_VAR),
      `${Math.ceil(112.4) + STICKY_TOP_CLEARANCE_PX}px`,
      'initial measurement writes ceil(height) + 16px'
    );
    assert.equal(instances.length, 1, 'creates one ResizeObserver');
    assert.equal(instances[0].observed[0], header1, 'observes #parent-mode-header');
    assert.equal(getObservedStickyHeaderForTest(), header1);

    // Simulate viewport narrow wrap increasing header height to 168px
    header1Height = 168;
    instances[0].cb();
    assert.equal(
      props.get(STICKY_TOP_OFFSET_VAR),
      `${168 + STICKY_TOP_CLEARANCE_PX}px`,
      'ResizeObserver callback updates --lh-sticky-top-offset'
    );

    // Simulate full app.innerHTML replacement: disconnect before second render
    header1.isConnected = false;
    disconnectStickyTopOffsetObserver();
    assert.equal(instances[0].disconnected, true, 'previous ResizeObserver disconnected');
    assert.equal(getObservedStickyHeaderForTest(), null, 'detached header reference cleared');

    // Second render mounts a new header element
    const header2 = {
      id: 'parent-mode-header',
      isConnected: true,
      getBoundingClientRect: () => ({ height: 84 })
    };
    const root2 = {
      querySelector: (sel) => (sel === '#parent-mode-header' ? header2 : null)
    };
    observeStickyTopChrome(root2, { targetDoc: mockDoc });
    assert.equal(instances.length, 2, 'creates fresh observer for new header');
    assert.equal(instances[1].disconnected, false);
    assert.equal(props.get(STICKY_TOP_OFFSET_VAR), `${84 + STICKY_TOP_CLEARANCE_PX}px`);

    // Calling observeStickyTopChrome again without explicit disconnect still disconnects previous observer
    observeStickyTopChrome({ querySelector: () => null }, { targetDoc: mockDoc });
    assert.equal(instances[1].disconnected, true, 'observer disconnected when header disappears');
    assert.equal(props.has(STICKY_TOP_OFFSET_VAR), false, 'CSS variable removed when no sticky header exists');
  } finally {
    disconnectStickyTopOffsetObserver();
    globalThis.ResizeObserver = origResizeObserver;
  }
});

await test('observeStickyTopChrome degrades safely when ResizeObserver is unavailable', () => {
  const props = new Map();
  const mockDoc = {
    documentElement: {
      style: {
        setProperty(k, v) { props.set(k, v); },
        removeProperty(k) { props.delete(k); }
      }
    }
  };
  const origResizeObserver = globalThis.ResizeObserver;
  delete globalThis.ResizeObserver;
  try {
    const header = {
      className: 'app-top-header',
      getBoundingClientRect: () => ({ height: 72 })
    };
    const root = {
      querySelector: (sel) => (sel === '.app-top-header' ? header : null)
    };
    const obs = observeStickyTopChrome(root, { targetDoc: mockDoc });
    assert.equal(obs, null, 'returns null without throwing when ResizeObserver is missing');
    assert.equal(props.get(STICKY_TOP_OFFSET_VAR), `${72 + STICKY_TOP_CLEARANCE_PX}px`);
  } finally {
    disconnectStickyTopOffsetObserver();
    globalThis.ResizeObserver = origResizeObserver;
  }
});

await test('AppShell renders Parent Mode #feedback-notice-banner in flow between #parent-mode-header and #main-content', () => {
  store.state.activeView = 'parent_portal';
  store.showNotice({
    title: 'Saved Settings',
    message: 'Bedtime updated to 8:00 PM',
    tone: 'success'
  });
  const bannerHtml = renderFeedbackNoticeModal();
  const shellHtml = renderAppShell({
    mode: 'standard',
    content: '<h1>Parent Portal</h1>',
    pageTitle: 'Parent Admin Portal',
    headerHtml: renderParentTopHeader(),
    bannerHtml,
    navHtml: '',
    modalsHtml: ''
  });

  const headerIdx = shellHtml.indexOf('id="parent-mode-header"');
  const slotIdx = shellHtml.indexOf('id="app-banner-slot"');
  const bannerIdx = shellHtml.indexOf('id="feedback-notice-banner"');
  const mainIdx = shellHtml.indexOf('<main id="main-content"');

  assert.ok(headerIdx > 0, '#parent-mode-header present');
  assert.ok(slotIdx > headerIdx, '#app-banner-slot appears after #parent-mode-header');
  assert.ok(bannerIdx > slotIdx && bannerIdx < mainIdx, '#feedback-notice-banner appears inside #app-banner-slot before #main-content');
  assert.ok(!/\bfixed\b/.test(bannerHtml), '#feedback-notice-banner is in normal document flow');
  assert.ok(!/\brole=/.test(bannerHtml) && !/\baria-live=/.test(bannerHtml), '#feedback-notice-banner has no inline role or aria-live');
  store.closeNotice();
});

await test('store.showNotice announces Parent Mode notices to #lh-live-region-polite and #lh-live-region-assertive', async () => {
  const regions = initLiveRegions();
  assert.ok(regions && regions.polite && regions.assertive, 'persistent body live regions mounted');

  const flushFrame = () => new Promise((resolve) => setTimeout(resolve, 25));

  // Info / Success -> polite (#lh-live-region-polite)
  for (const view of ['parent_portal', 'parent_studio']) {
    store.state.activeView = view;
    regions.polite.textContent = '';
    regions.assertive.textContent = '';

    store.showNotice({
      title: 'Changes Saved',
      message: `Updated in ${view}`,
      tone: 'success'
    });
    await flushFrame();
    assert.ok(
      document.getElementById(LIVE_REGION_POLITE_ID).textContent.includes(`Updated in ${view}`),
      `${view} success notice written to #lh-live-region-polite`
    );
    assert.equal(document.getElementById(LIVE_REGION_ASSERTIVE_ID).textContent, '', 'assertive region untouched for success');

    regions.polite.textContent = '';
    store.showNotice({
      title: 'Sync Info',
      message: 'Cloud sync up to date',
      tone: 'info'
    });
    await flushFrame();
    assert.ok(
      document.getElementById(LIVE_REGION_POLITE_ID).textContent.includes('Cloud sync up to date'),
      `${view} info notice written to #lh-live-region-polite`
    );

    // Warning / Error -> assertive (#lh-live-region-assertive)
    regions.polite.textContent = '';
    regions.assertive.textContent = '';
    store.showNotice({
      title: 'Validation Warning',
      message: 'Please enter a valid PIN',
      tone: 'warning'
    });
    await flushFrame();
    assert.ok(
      document.getElementById(LIVE_REGION_ASSERTIVE_ID).textContent.includes('Please enter a valid PIN'),
      `${view} warning notice written to #lh-live-region-assertive`
    );
    assert.equal(document.getElementById(LIVE_REGION_POLITE_ID).textContent, '', 'polite region untouched for warning');

    regions.assertive.textContent = '';
    store.showNotice({
      title: 'Save Failed',
      message: 'Server rejected update',
      tone: 'error'
    });
    await flushFrame();
    assert.ok(
      document.getElementById(LIVE_REGION_ASSERTIVE_ID).textContent.includes('Server rejected update'),
      `${view} error notice written to #lh-live-region-assertive`
    );
  }

  // Kid Mode notice does NOT announce via Parent Mode banner path
  store.state.activeView = 'dashboard';
  regions.polite.textContent = '';
  regions.assertive.textContent = '';
  store.showNotice({ title: 'Kid Modal', message: 'Not enough coins', tone: 'warning' });
  await flushFrame();
  assert.equal(document.getElementById(LIVE_REGION_ASSERTIVE_ID).textContent, '', 'Kid Mode modal does not use Parent Mode live announcement');
  assert.equal(document.getElementById(LIVE_REGION_POLITE_ID).textContent, '', 'Kid Mode modal does not use Parent Mode live announcement');
  store.closeNotice();
});

console.log(`\n=============================================`);
console.log(`STICKY OFFSET & BANNER FLOW TESTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================`);
process.exit(failed > 0 ? 1 : 0);
