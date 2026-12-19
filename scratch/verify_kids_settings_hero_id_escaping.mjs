// Regression test: escape hero ID attributes in SettingsTabPanel Kids & Routines sections
// so cloud-synced hero IDs containing quotes/HTML cannot break out of quoted attributes.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { escapeHtml } from '../src/utils/escapeHtml.js';
import {
  renderSettingsTab,
  setActiveSettingsSection
} from '../src/views/SettingsTabPanel.js';

let passed = 0;
function check(cond, msg) {
  assert.ok(cond, msg);
  passed += 1;
  console.log(`  ✅ ${msg}`);
}

console.log('\n🧪 Verifying SettingsTabPanel hero ID attribute escaping...\n');

// 1. Cloud-hydrated hero with quote-breaking canary ID in Kids section
const canaryToken = 'inert-attr-canary-8842';
const canaryHeroId = `hero-1" data-canary="${canaryToken}`;
const escapedCanaryId = escapeHtml(canaryHeroId);

store.hydrateFromCloud({
  householdCode: 'TEST42',
  heroes: [
    {
      id: canaryHeroId,
      name: 'Alex',
      role: 'Explorer',
      avatar: '',
      gameDifficulty: 'medium',
      readingFont: false
    }
  ]
});

setActiveSettingsSection('kids');
const kidsHtml = renderSettingsTab({
  heroes: store.state.heroes,
  settings: store.state.settings || {}
});

const rawPattern = `" data-canary="${canaryToken}"`;
const escapedPattern = `&quot; data-canary=&quot;${canaryToken}`;
const unescapedMatches = kidsHtml.split(rawPattern).length - 1;
const escapedMatches = kidsHtml.split(escapedPattern).length - 1;

check(unescapedMatches === 0, `Kids section has 0 unescaped attribute breakouts (got ${unescapedMatches})`);
check(escapedMatches >= 3, `Kids section escapes hero ID across all attribute sinks (got ${escapedMatches})`);
check(
  kidsHtml.includes(`data-kid-id="${escapedCanaryId}"`),
  'Kids section escapes data-kid-id attribute'
);
check(
  kidsHtml.includes(`data-kid-standards-breakdown="${escapedCanaryId}"`),
  'Kids section escapes data-kid-standards-breakdown attribute'
);

// 2. Routines section continues to escape data-kid-id via renderToggleButton
setActiveSettingsSection('routines');
const routinesHtml = renderSettingsTab({
  heroes: store.state.heroes,
  settings: store.state.settings || {}
});
const routinesUnescaped = routinesHtml.split(rawPattern).length - 1;
const routinesEscaped = routinesHtml.split(escapedPattern).length - 1;
check(routinesUnescaped === 0, `Routines section has 0 unescaped attribute breakouts (got ${routinesUnescaped})`);
check(routinesEscaped >= 2, `Routines section escapes data-kid-id on hygiene toggles (got ${routinesEscaped})`);

// 3. Edge cases: standard UUID/alphanumeric IDs stay identical, null/undefined render empty
setActiveSettingsSection('kids');
const edgeHtml = renderSettingsTab({
  heroes: [
    { id: 'hero-uuid-1234', name: 'Sam', role: 'Scout', avatar: '', gameDifficulty: 'easy', readingFont: true },
    { id: undefined, name: 'NoId', role: 'Helper', avatar: '', gameDifficulty: 'hard', readingFont: false }
  ],
  settings: store.state.settings || {}
});
check(
  edgeHtml.includes('data-kid-id="hero-uuid-1234"') &&
    edgeHtml.includes('data-kid-standards-breakdown="hero-uuid-1234"'),
  'Standard alphanumeric/UUID hero IDs render identically'
);
check(
  !edgeHtml.includes('data-kid-id="undefined"') &&
    !edgeHtml.includes('data-kid-standards-breakdown="undefined"'),
  'Undefined hero ID does not render literal "undefined" in attributes'
);
check(
  edgeHtml.includes('data-kid-id=""') &&
    edgeHtml.includes('data-kid-standards-breakdown=""'),
  'Undefined hero ID renders empty string attributes via escapeHtml'
);

console.log(`\n🎉 All ${passed} SettingsTabPanel hero ID escaping checks passed!\n`);
process.exit(0);
