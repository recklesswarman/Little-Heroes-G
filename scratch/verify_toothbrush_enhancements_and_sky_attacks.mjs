// scratch/verify_toothbrush_enhancements_and_sky_attacks.mjs
// Verification suite for AI Toothbrush Timer Platform Enhancements & Upgrades

import './setup_mock_env.js';
import { renderLiveRexWidget } from '../src/components/LiveRexWidget.js';
import { store } from '../src/state/store.js';

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  ✅ PASS: ${message}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${message}`);
    failed++;
  }
}

console.log('\n🧪 Starting AI Toothbrush Enhancements & Sky Attacks Verification...\n');

// =========================================================================
// APP-WIDE DOCKED LIVE REX HEADER BUTTON & BATTLE HIDING
// =========================================================================
console.log('\n--- Testing Docked Live Rex Header Button & Battle Hiding ---');
store.state.activeView = 'dashboard';
const rexHtml = renderLiveRexWidget();

assert(rexHtml.includes('w-11 h-11 min-w-[44px] min-h-[44px]'), 'Docked Live Rex mascot button has the 44x44 header tap target');
assert(rexHtml.includes('width="40"') && rexHtml.includes('height="40"'), 'Skeletal face viewer canvas sized to 40x40');
assert(rexHtml.includes('w-4 h-4'), 'Status pill badge sized to compact w-4 h-4');
assert(!rexHtml.includes('fixed bottom-20'), 'Live Rex widget no longer uses fixed bottom-right overlay positioning');
store.state.activeView = 'battle';
assert(renderLiveRexWidget() === '', 'Docked Live Rex button is hidden during battle view');
store.state.activeView = 'dashboard';

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);
