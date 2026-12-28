/**
 * scratch/verify_bedtime_voice_picker.mjs
 *
 * Regression coverage for the Parent Portal "Bedtime Storybook Narrator
 * Voice" setting: parents can override which companion pet's voice reads
 * bedtime stories, independent of whichever pet the child currently has
 * active. Verifies the store default/getter, that bedtimeStoryService's
 * resolveBedtimeNarratorPetId() helper actually prefers the override, and
 * that the Parent Portal settings tab renders a selectable option per pet.
 */
import './setup_mock_env.js';
import assert from 'node:assert';

let passed = 0;
let failed = 0;

function check(desc, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${desc}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${desc} -> ${err.message}`);
    failed++;
  }
}

async function run() {
  console.log('🧪 Bedtime Storybook Narrator Voice Picker Verification\n');

  const { store } = await import('../src/state/store.js');
  const { resolveBedtimeNarratorPetId } = await import('../src/services/bedtimeStoryService.js');
  const { PETS_DATABASE } = await import('../src/data/petsData.js');
  const { renderParentPortalView, setActiveAdminTab } = await import('../src/views/ParentPortalView.js');

  store.state.selectedHero = { id: 'hero_voice_test', name: 'Test Hero', activePetId: '1', bedtimeHistory: [] };
  store.state.heroes = [store.state.selectedHero];

  check('bedtimeSanctuaryState defaults bedtimeVoicePetId to null (match active companion)', () => {
    store.state.bedtimeSanctuaryState = undefined;
    const sanctuary = store.getBedtimeSanctuaryState();
    assert.strictEqual(sanctuary.bedtimeVoicePetId, null);
  });

  check('resolveBedtimeNarratorPetId matches active companion (fallbackPetId) when no override is set', () => {
    store.updateBedtimeSanctuaryState({ bedtimeVoicePetId: null });
    assert.strictEqual(resolveBedtimeNarratorPetId('raptor'), 'raptor');
    assert.strictEqual(resolveBedtimeNarratorPetId('6'), '6');
  });

  check('resolveBedtimeNarratorPetId falls back to luna only when fallbackPetId is empty', () => {
    store.updateBedtimeSanctuaryState({ bedtimeVoicePetId: null });
    assert.strictEqual(resolveBedtimeNarratorPetId(''), 'luna');
    assert.strictEqual(resolveBedtimeNarratorPetId(null), 'luna');
    assert.strictEqual(resolveBedtimeNarratorPetId(), 'luna');
  });

  check('resolveBedtimeNarratorPetId prefers the parent-chosen override over the active companion', () => {
    store.updateBedtimeSanctuaryState({ bedtimeVoicePetId: 'stego' });
    assert.strictEqual(resolveBedtimeNarratorPetId('raptor'), 'stego');
    assert.strictEqual(resolveBedtimeNarratorPetId('6'), 'stego');
  });

  check('Clearing the override (back to null) restores matching the active companion', () => {
    store.updateBedtimeSanctuaryState({ bedtimeVoicePetId: null });
    assert.strictEqual(resolveBedtimeNarratorPetId('raptor'), 'raptor');
  });

  check('Parent Portal Story Controls tab renders a selectable voice option for all 24 companion pets plus the default', () => {
    setActiveAdminTab('story');
    const html = renderParentPortalView();
    assert.ok(html.includes('Bedtime Storybook Narrator Voice'), 'Section heading must render');
    const optionCount = (html.match(/data-bedtime-voice-pet-id/g) || []).length;
    assert.strictEqual(optionCount, PETS_DATABASE.length + 1, `Expected ${PETS_DATABASE.length + 1} options (24 pets + match-active default), got ${optionCount}`);
  });

  check('Every voice has its own "Hear it" button, and the default one plays the pet the child has out', () => {
    store.state.selectedHero.activePetId = '24';
    setActiveAdminTab('story');
    const html = renderParentPortalView();
    const previews = [...html.matchAll(/data-bedtime-voice-preview="([^"]*)" data-voice-name="([^"]*)" aria-label="([^"]*)"/g)];
    assert.strictEqual(previews.length, PETS_DATABASE.length + 1);
    assert.deepStrictEqual(previews[0].slice(1), ['24', 'Ollie', 'Hear Ollie']);
    assert.ok(previews.every(([, id, name]) => id && name), 'Every button names a voice');
    store.state.selectedHero.activePetId = '1';
  });

  const { previewStoryVoice, stopStoryVoicePreview } = await import('../src/services/storyAudioService.js');
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => new Promise(() => {}); // the Pi never answers
  const before = store.getBedtimeNarratorPetId('hero_voice_test');
  const usual = await previewStoryVoice('Hello there', '2', { waitMs: 20 });
  const stoppedRun = previewStoryVoice('Hello again', '3', { waitMs: 50 });
  stopStoryVoicePreview();
  const stopped = await stoppedRun;
  globalThis.fetch = realFetch;
  check('A sample falls back to the usual voice when the Pi is slow, stops on request and saves nothing', () => {
    assert.strictEqual(usual, 'voice');
    assert.strictEqual(stopped, 'stopped');
    assert.strictEqual(store.getBedtimeNarratorPetId('hero_voice_test'), before);
  });

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exitCode = 1;
  process.exit(process.exitCode || 0);
}

run().catch((err) => {
  console.error('❌ Test suite crashed:', err);
  process.exit(1);
});
