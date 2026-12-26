// Verification for Parent 3D Studio:
// 1. Structured artwork persistence in studioArtService (persistStudioImageResult + backwards-compatible persistStudioImage)
// 2. Inline background sync deferral for pets/world_map updates during active Studio sessions + Refresh Studio button
// 3. SpeechRecognition cleanup on unmount (abort with stop fallback) and stale session-token/instance callback guards
// 4. Inline artwork recovery bar on publish persistence failure ("Retry Save & Publish", "Publish Without Artwork", "Keep Editing")
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { sensorPermissionService } from '../src/services/sensorPermissionService.js';
import {
  persistStudioImage,
  persistStudioImageResult
} from '../src/services/studioArtService.js';
import {
  mount,
  update,
  unmount,
  setStudioCategoryForTest,
  setStudioArtworkForTest,
  getStudioStateForTest
} from '../src/views/ParentStudioView.js';

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    failed++;
  }
}

console.log('🛡️ --- Parent Studio Sync Deferral, Mic Cleanup & Artwork Recovery Verification --- 🛡️');

// ---------------------------------------------------------------------------
// 1. studioArtService: persistStudioImageResult + backwards compatibility
// ---------------------------------------------------------------------------
await check('persistStudioImageResult distinguishes missing_input from thumbnail_failed and inline success while persistStudioImage stays string-compatible', async () => {
  const emptyRes = await persistStudioImageResult('');
  assert.deepEqual(emptyRes, { ok: false, status: 'missing_input', image: '' });

  const svgRes = await persistStudioImageResult('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=');
  assert.deepEqual(svgRes, { ok: false, status: 'missing_input', image: '' });

  const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const OrigImage = globalThis.Image;
  const origCreateElement = document.createElement.bind(document);
  try {
    // Case A: image fails to load -> thumbnail_failed
    globalThis.Image = class FailingImage {
      set src(_val) {
        queueMicrotask(() => this.onerror?.(new Error('decode failed')));
      }
    };
    const failedThumbRes = await persistStudioImageResult(samplePng);
    assert.deepEqual(failedThumbRes, { ok: false, status: 'thumbnail_failed', image: '' });
    assert.equal(await persistStudioImage(''), '', 'persistStudioImage returns empty string for missing input');
    assert.equal(await persistStudioImage(samplePng), '', 'persistStudioImage returns empty string when thumbnail encoding fails');

    // Case B: image loads and canvas encodes -> inline success
    globalThis.Image = class SucceedingImage {
      constructor() {
        this.naturalWidth = 64;
        this.naturalHeight = 64;
      }
      set src(_val) {
        queueMicrotask(() => this.onload?.());
      }
    };
    document.createElement = (tag) => {
      const el = origCreateElement(tag);
      if (String(tag).toLowerCase() === 'canvas') {
        el.toDataURL = () => 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
      }
      return el;
    };
    const inlineRes = await persistStudioImageResult(samplePng);
    assert.equal(inlineRes.ok, true);
    assert.equal(inlineRes.status, 'inline');
    assert.ok(inlineRes.image.startsWith('data:image/webp;base64,'));
    assert.equal(await persistStudioImage(samplePng), inlineRes.image, 'persistStudioImage returns encoded string on success');
  } finally {
    globalThis.Image = OrigImage;
    document.createElement = origCreateElement;
  }
});

// ---------------------------------------------------------------------------
// 2. Background sync deferral & Refresh Studio button
// ---------------------------------------------------------------------------
await check('Background pets/world_map updates while typing in #studio-item-name defer mount(), preserve DOM, and show #studio-deferred-sync-banner', async () => {
  unmount();
  setStudioCategoryForTest('weapon');

  let mountHtmlCalls = 0;
  const ctx = {
    setMainContent(html) {
      mountHtmlCalls++;
      document.body.setMockHtml(html);
    }
  };
  const root = document.body;

  mount(root, ctx);
  assert.equal(mountHtmlCalls, 1, 'initial mount renders once');

  const bannerBefore = document.getElementById('studio-deferred-sync-banner');
  assert.ok(bannerBefore, 'renders #studio-deferred-sync-banner');
  assert.equal(bannerBefore.getAttribute('role'), 'status', 'banner has role="status"');
  assert.equal(bannerBefore.getAttribute('aria-live'), 'polite', 'banner has aria-live="polite"');
  assert.ok(bannerBefore.classList.contains('hidden'), 'banner starts hidden');

  const refreshBtn = document.getElementById('studio-deferred-refresh-btn');
  assert.ok(refreshBtn, 'renders #studio-deferred-refresh-btn');
  assert.ok((refreshBtn.className || '').includes('min-h-[44px]'), 'Refresh Studio button keeps min-h-[44px]');

  // Simulate typing in #studio-item-name
  const nameInput = document.getElementById('studio-item-name');
  assert.ok(nameInput, 'renders #studio-item-name');
  nameInput.value = 'Galaxy Brush Saber';
  nameInput.dispatchEvent({ type: 'input', target: nameInput });

  // Fire background pets update -> must NOT remount, must show banner
  update(store.getState(), new Set(['pets']), root, ctx);
  assert.equal(mountHtmlCalls, 1, 'background pets update does not call mount() while editing');
  assert.equal(
    document.getElementById('studio-item-name'),
    nameInput,
    'DOM input node is preserved without teardown'
  );
  assert.equal(
    bannerBefore.classList.contains('hidden'),
    false,
    'deferred banner becomes visible in place'
  );
  assert.equal(getStudioStateForTest().studioDeferredBackgroundRender, true);

  // Fire background world_map update -> still deferred
  update(store.getState(), new Set(['world_map']), root, ctx);
  assert.equal(mountHtmlCalls, 1, 'background world_map update is also deferred while editing');

  // Add a custom pet in store and click Refresh Studio -> clears flags and renders latest data
  const extractPublishedCount = () => {
    const html = document.body.innerHTML || '';
    const m = html.match(/id="studio-published-count"[^>]*>\s*(\d+)\s+Published/i);
    assert.ok(m, 'renders #studio-published-count badge');
    return Number(m[1]);
  };
  const publishedBefore = extractPublishedCount();
  store.addCustomAIPet(
    { id: 'verify_deferred_pet_1', name: 'Comet Pup', archetype: 'beast' },
    'magic_egg'
  );

  const origNotify = store.notify.bind(store);
  let notifySlices = null;
  store.notify = (slices) => {
    notifySlices = slices;
    origNotify(slices);
    update(store.getState(), slices ? new Set(slices) : null, root, ctx);
  };
  try {
    refreshBtn.click();
  } finally {
    store.notify = origNotify;
  }

  assert.deepEqual(notifySlices, ['parent_studio'], 'Refresh Studio triggers parent_studio slice update');
  assert.equal(mountHtmlCalls, 2, 'Refresh Studio triggers fresh Studio mount');
  const stateAfter = getStudioStateForTest();
  assert.equal(stateAfter.studioDeferredBackgroundRender, false, 'deferred flag cleared after Refresh Studio');
  assert.deepEqual(stateAfter.studioDirtyInputIds, [], 'dirty input flags cleared after Refresh Studio');
  assert.ok(
    document.getElementById('studio-deferred-sync-banner')?.classList.contains('hidden'),
    'banner is hidden again after Refresh Studio'
  );
  const publishedAfter = extractPublishedCount();
  assert.equal(publishedAfter, publishedBefore + 1, 'fresh render reflects latest pets data');

  unmount();
});

await check('Focused #studio-item-name defers background pets update even before input event fires', async () => {
  unmount();
  let mountHtmlCalls = 0;
  const ctx = {
    setMainContent(html) {
      mountHtmlCalls++;
      document.body.setMockHtml(html);
    }
  };
  mount(document.body, ctx);
  const nameInput = document.getElementById('studio-item-name');
  const prevActive = document.activeElement;
  document.activeElement = nameInput;
  try {
    update(store.getState(), new Set(['pets']), document.body, ctx);
    assert.equal(mountHtmlCalls, 1, 'focused input defers background pets render');
    assert.equal(
      document.getElementById('studio-deferred-sync-banner')?.classList.contains('hidden'),
      false,
      'banner shown when focused input defers render'
    );
  } finally {
    document.activeElement = prevActive;
    unmount();
  }
});

// ---------------------------------------------------------------------------
// 3. SpeechRecognition cleanup on unmount & stale callback guards
// ---------------------------------------------------------------------------
await check('unmount() during active voice dictation aborts SpeechRecognition, resets isRecordingVoice, and suppresses late callbacks', async () => {
  unmount();
  sensorPermissionService.resetCache();

  const origNav = globalThis.navigator;
  const origRec = globalThis.window.SpeechRecognition;
  const origNotify = store.notify.bind(store);

  const instances = [];
  let notifyCount = 0;

  sensorPermissionService.recordGrant('microphone');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      ...(origNav || {}),
      mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
      permissions: { query: async () => ({ state: 'granted' }) }
    }
  });

  globalThis.window.SpeechRecognition = class MockStudioSpeechRec {
    constructor() {
      this.started = false;
      this.aborted = false;
      this.stopped = false;
      this.savedHandlers = {};
      instances.push(this);
    }
    start() {
      this.started = true;
      // Save references to the handlers as a browser would if an event was already queued
      this.savedHandlers = {
        onstart: this.onstart,
        onresult: this.onresult,
        onend: this.onend,
        onerror: this.onerror
      };
    }
    abort() {
      this.aborted = true;
    }
    stop() {
      this.stopped = true;
    }
  };

  let mountCount = 0;
  const ctx = {
    setMainContent(html) {
      mountCount++;
      document.body.setMockHtml(html);
    }
  };

  store.notify = (slices) => {
    notifyCount++;
    origNotify(slices);
    update(store.getState(), slices ? new Set(slices) : null, document.body, ctx);
  };

  try {
    mount(document.body, ctx);
    document.getElementById('studio-voice-mic-btn').click();
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(instances.length, 1, 'SpeechRecognition instance created');
    const rec = instances[0];
    assert.equal(rec.started, true, 'SpeechRecognition started');
    assert.equal(getStudioStateForTest().isRecordingVoice, true, 'isRecordingVoice is true while dictating');

    // Background pets update during active dictation must be deferred
    const mountsBeforeBg = mountCount;
    update(store.getState(), new Set(['pets']), document.body, ctx);
    assert.equal(mountCount, mountsBeforeBg, 'background pets update deferred during active voice dictation');

    // Unmount mid-dictation
    const notifiesBeforeUnmount = notifyCount;
    const promptBeforeUnmount = getStudioStateForTest().studioPromptText;
    unmount();

    assert.equal(rec.aborted, true, 'unmount() calls rec.abort()');
    assert.equal(rec.onstart, null, 'unmount() detaches onstart');
    assert.equal(rec.onresult, null, 'unmount() detaches onresult');
    assert.equal(rec.onend, null, 'unmount() detaches onend');
    assert.equal(rec.onerror, null, 'unmount() detaches onerror');
    assert.equal(getStudioStateForTest().isRecordingVoice, false, 'isRecordingVoice reset to false');
    assert.equal(getStudioStateForTest().hasSpeechRecognition, false, 'studioSpeechRecognition nulled');

    // Fire late queued browser callbacks after unmount -> must be ignored completely
    rec.savedHandlers.onstart?.();
    rec.savedHandlers.onresult?.({ results: [[{ transcript: 'Stale late transcript' }]] });
    rec.savedHandlers.onerror?.({ error: 'network' });
    rec.savedHandlers.onend?.();

    assert.equal(notifyCount, notifiesBeforeUnmount, 'late callbacks after unmount never call store.notify()');
    assert.equal(getStudioStateForTest().studioPromptText, promptBeforeUnmount, 'late onresult never mutates studioPromptText');
    assert.equal(getStudioStateForTest().isRecordingVoice, false, 'isRecordingVoice remains false');

    // Also verify stop() fallback when abort() is unavailable
    globalThis.window.SpeechRecognition = class MockStopOnlySpeechRec {
      constructor() {
        this.stopped = false;
        instances.push(this);
      }
      start() {}
      stop() {
        this.stopped = true;
      }
    };
    mount(document.body, ctx);
    document.getElementById('studio-voice-mic-btn').click();
    await new Promise((r) => setTimeout(r, 20));
    const stopOnlyRec = instances[1];
    unmount();
    assert.equal(stopOnlyRec.stopped, true, 'unmount() falls back to stop() when abort() is not defined');
  } finally {
    store.notify = origNotify;
    globalThis.window.SpeechRecognition = origRec;
    if (origNav !== undefined) {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNav });
    }
    unmount();
  }
});

// ---------------------------------------------------------------------------
// 4. Inline artwork recovery bar on publish failure
// ---------------------------------------------------------------------------
await check('Publish pauses with inline recovery bar when artwork save fails, preserves artwork/history/form, and supports Keep Editing, Retry Save & Publish, and Publish Without Artwork', async () => {
  unmount();
  setStudioCategoryForTest('weapon');

  const sampleArt = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const priorHistory = [{ image: 'data:image/png;base64,AAAA', hasAlpha: false }];
  let persistMode = 'fail_empty'; // 'fail_empty' | 'throw' | 'succeed'
  let persistCalls = 0;

  setStudioArtworkForTest({
    image: sampleArt,
    history: priorHistory,
    hasAlpha: false,
    persistImpl: async () => {
      persistCalls++;
      if (persistMode === 'fail_empty') return { ok: false, status: 'thumbnail_failed', image: '' };
      if (persistMode === 'throw') throw new Error('canvas encoding boom');
      return { ok: true, status: 'inline', image: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=' };
    }
  });

  const ctx = {
    setMainContent(html) {
      document.body.setMockHtml(html);
    }
  };
  const origNotify = store.notify.bind(store);
  store.notify = (slices) => {
    origNotify(slices);
    update(store.getState(), slices ? new Set(slices) : null, document.body, ctx);
  };

  try {
    mount(document.body, ctx);

    // Edit form fields
    const nameInput = document.getElementById('studio-item-name');
    const descInput = document.getElementById('studio-item-desc');
    nameInput.value = 'Star-Plasma Saber';
    nameInput.dispatchEvent({ type: 'input', target: nameInput });
    descInput.value = 'Glowing plasma blade with +30% attack power';
    descInput.dispatchEvent({ type: 'input', target: descInput });

    const weaponsBefore = store.getParentCustomWeapons().length;

    // 4a. Click Publish Reward Live when persist returns thumbnail_failed -> pauses before store commit
    document.getElementById('studio-gear-publish-btn').click();
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(persistCalls, 1, 'attempted image persistence once');
    assert.equal(store.getParentCustomWeapons().length, weaponsBefore, 'item is NOT published silently on artwork save failure');

    const stateAfterFail = getStudioStateForTest();
    assert.equal(stateAfterFail.studioGeneratedImage, sampleArt, 'studioGeneratedImage remains intact');
    assert.equal(stateAfterFail.studioArtHistory.length, 1, 'studioArtHistory remains intact');
    assert.equal(stateAfterFail.studioItemName, 'Star-Plasma Saber', 'form item name remains intact');
    assert.equal(stateAfterFail.studioItemDesc, 'Glowing plasma blade with +30% attack power', 'form item desc remains intact');
    assert.equal(stateAfterFail.studioArtworkSaveFailed, true, 'studioArtworkSaveFailed flag is set');

    const recoveryBar = document.getElementById('studio-artwork-recovery-bar');
    assert.ok(recoveryBar, 'renders #studio-artwork-recovery-bar');
    assert.equal(recoveryBar.getAttribute('role'), 'alert', 'recovery bar has role="alert"');
    const retryBtn = document.getElementById('studio-art-recovery-retry-btn');
    const withoutArtBtn = document.getElementById('studio-art-recovery-without-art-btn');
    const keepEditingBtn = document.getElementById('studio-art-recovery-keep-editing-btn');
    assert.ok(retryBtn && withoutArtBtn && keepEditingBtn, 'renders all three recovery buttons');
    assert.ok((retryBtn.className || '').includes('min-h-[44px]'), 'Retry button has min-h-[44px]');
    assert.ok((withoutArtBtn.className || '').includes('min-h-[44px]'), 'Publish Without Artwork button has min-h-[44px]');
    assert.ok((keepEditingBtn.className || '').includes('min-h-[44px]'), 'Keep Editing button has min-h-[44px]');

    // 4b. Click "Keep Editing" -> dismisses recovery bar while preserving artwork
    keepEditingBtn.click();
    assert.equal(getStudioStateForTest().studioArtworkSaveFailed, false, 'Keep Editing clears error flag');
    assert.equal(getStudioStateForTest().studioGeneratedImage, sampleArt, 'Keep Editing preserves artwork');
    assert.equal(document.getElementById('studio-artwork-recovery-bar'), null, 'recovery bar dismissed');

    // 4c. Publish when persist throws -> shows recovery bar again
    persistMode = 'throw';
    document.getElementById('studio-gear-publish-btn').click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(store.getParentCustomWeapons().length, weaponsBefore, 'throwing persist does not publish item');
    assert.ok(document.getElementById('studio-artwork-recovery-bar'), 'recovery bar renders when persist throws');
    assert.ok(!(document.body.innerHTML || '').includes('canvas encoding boom'), 'recovery bar never leaks internal error messages');

    // 4d. Click "Retry Save & Publish" when persist succeeds -> publishes with artwork!
    persistMode = 'succeed';
    document.getElementById('studio-art-recovery-retry-btn').click();
    await new Promise((r) => setTimeout(r, 20));
    const weaponsAfterRetry = store.getParentCustomWeapons();
    assert.equal(weaponsAfterRetry.length, weaponsBefore + 1, 'Retry Save & Publish publishes the weapon');
    const publishedWithArt = weaponsAfterRetry.find((w) => w.name === 'Star-Plasma Saber');
    assert.ok(publishedWithArt, 'published weapon keeps edited name');
    assert.ok(publishedWithArt.image && publishedWithArt.image.startsWith('data:image/webp;base64,'), 'published weapon includes saved artwork');
    assert.equal(getStudioStateForTest().studioGeneratedImage, null, 'artwork cleared after successful publish');
    assert.equal(document.getElementById('studio-artwork-recovery-bar'), null, 'recovery bar cleared after successful publish');

    // 4e. Now test "Publish Without Artwork" path
    setStudioArtworkForTest({
      image: sampleArt,
      history: priorHistory,
      hasAlpha: false,
      persistImpl: async () => ({ ok: false, status: 'thumbnail_failed', image: '' })
    });
    mount(document.body, ctx);
    const nameInput2 = document.getElementById('studio-item-name');
    nameInput2.value = 'Default Icon Saber';
    nameInput2.dispatchEvent({ type: 'input', target: nameInput2 });

    document.getElementById('studio-gear-publish-btn').click();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(document.getElementById('studio-artwork-recovery-bar'), 'recovery bar shown before Publish Without Artwork');

    const countBeforeNoArt = store.getParentCustomWeapons().length;
    document.getElementById('studio-art-recovery-without-art-btn').click();
    await new Promise((r) => setTimeout(r, 20));

    const weaponsAfterNoArt = store.getParentCustomWeapons();
    assert.equal(weaponsAfterNoArt.length, countBeforeNoArt + 1, 'Publish Without Artwork publishes the item');
    const publishedNoArt = weaponsAfterNoArt.find((w) => w.name === 'Default Icon Saber');
    assert.ok(publishedNoArt, 'published item keeps edited name');
    assert.ok(!publishedNoArt.image, 'Publish Without Artwork publishes with empty pictureFields');
    assert.match(
      getStudioStateForTest().studioPublishFeedback,
      /default icon/i,
      'confirmation feedback notes the default icon was used'
    );
  } finally {
    store.notify = origNotify;
    setStudioArtworkForTest({ image: null, history: [], persistImpl: null });
    unmount();
  }
});

console.log(`\n📊 Studio Sync/Mic/Artwork Recovery Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
