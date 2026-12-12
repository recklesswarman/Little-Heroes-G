// Scratch verification test for Zero-Lag Preset Phrase Companion Widget
import './setup_mock_env.js';
import assert from 'node:assert';
import { getKidProfileName, playEmotionSFX, renderLiveRexWidget, renderRexAvatarSvg } from '../src/components/LiveRexWidget.js';
import { store } from '../src/state/store.js';

console.log('--- Testing Rex Companion Widget & Emotion SFX ---');

// 1. Kid Profile Name Resolution
console.log('1. Testing Kid Profile Name Resolution...');
const defaultName = getKidProfileName();
console.log('Current resolved name:', defaultName);
assert(typeof defaultName === 'string' && defaultName.length > 0, 'Name is a non-empty string');
console.log('✓ Kid profile name resolution verified');

// 2. Emotion SFX Mapping
console.log('2. Testing Emotion SFX Dispatch...');
assert.doesNotThrow(() => {
  playEmotionSFX('excited');
  playEmotionSFX('happy');
  playEmotionSFX('proud');
  playEmotionSFX('gentle');
  playEmotionSFX('sleepy');
  playEmotionSFX(null);
}, 'Emotion SFX dispatches cleanly without errors');
console.log('✓ Emotion-synchronized Dino SFX verified');

// 3. Zero-Lag Floating Companion Widget Markup (Live Chat Modal Removed)
console.log('3. Testing Zero-Lag Floating Companion Widget Markup...');
store.state.isAuthenticated = true;
store.state.activeView = 'dashboard';
const html = renderLiveRexWidget();
assert(!html.includes('id="live-rex-container"'), 'Fixed floating container removed');
assert(html.includes('id="live-rex-floating-btn"'), 'Docked companion button rendered');
assert(html.includes('id="floating-mascot-skeletal-canvas"'), 'Animated skeletal face viewer rendered');
assert(html.includes('id="live-rex-speaking-rings"'), 'Aura ripple ring indicator rendered');
assert(!html.includes('id="live-rex-modal-card"'), 'Live chat modal card completely removed');
assert(!html.includes('id="rex-waveform-bars"'), 'Live chat mic bars completely removed');
assert(!/pink|purple|magenta|violet|#f472b6|#ec4899|#a855f7/i.test(html + renderRexAvatarSvg()), 'Strict Explorer Palette enforced');
console.log('✓ Zero-lag preset phrase companion widget rendered properly');

console.log('\n--- ALL REX COMPANION WIDGET & AUDIO TESTS PASSED 100% ---');
process.exit(0);
