// Verification for Parent Studio three-workflow grouping, plain labels,
// accurate Published counter across all 8 collections, and simplified two-mode preview switcher.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import {
  renderParentStudioContent,
  setStudioCategoryForTest
} from '../src/views/ParentStudioView.js';
import { renderParentTopHeader } from '../src/components/TopHeader.js';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.message}`);
    failed++;
  }
}

console.log('🎨 --- Parent Studio Workflows & Plain Labels Verification --- 🎨');

check('Default Parent Studio shows three workflow groups and unique plain-language subtype labels', () => {
  setStudioCategoryForTest('gear');
  const html = renderParentStudioContent();

  // Three top-level workflow groups
  assert.ok(html.includes('Hero &amp; Pet Items'), 'renders Hero & Pet Items workflow');
  assert.ok(html.includes('Quest Adventures'), 'renders Quest Adventures workflow');
  assert.ok(html.includes('Island &amp; Companions'), 'renders Island & Companions workflow');
  assert.equal((html.match(/class="studio-workflow-tab/g) || []).length, 3, 'renders exactly 3 workflow tabs');

  // Five subtypes under Hero & Pet Items with unique plain labels and title + aria-label
  for (const label of ['Weapons', 'Pet Gear', 'HQ Furniture', 'Pet Toys', 'Pet Snacks']) {
    assert.ok(html.includes(`<span>${label}</span>`), `renders subtype label "${label}"`);
  }
  const pills = html.match(/<button[^>]*class="studio-category-pill[^"]*"[^>]*>/g) || [];
  assert.equal(pills.length, 5, 'Hero & Pet Items shows 5 subtype pills');
  for (const pill of pills) {
    assert.ok(pill.includes('title="'), `subtype pill includes title attribute: ${pill}`);
    assert.ok(pill.includes('aria-label="'), `subtype pill includes aria-label attribute: ${pill}`);
    assert.ok(pill.includes('min-h-[44px]'), `subtype pill meets 44px touch target: ${pill}`);
  }

  // Quest Adventures group
  setStudioCategoryForTest('boss');
  const questHtml = renderParentStudioContent();
  assert.ok(questHtml.includes('<span>Quest Bosses</span>'), 'Quest Adventures renders Quest Bosses');
  assert.equal((questHtml.match(/class="studio-category-pill/g) || []).length, 1, 'Quest Adventures shows 1 subtype pill');

  // Island & Companions group
  setStudioCategoryForTest('pet');
  const islandHtml = renderParentStudioContent();
  assert.ok(islandHtml.includes('<span>Pet Eggs</span>'), 'Island & Companions renders Pet Eggs');
  assert.ok(islandHtml.includes('<span>Map Stashes</span>'), 'Island & Companions renders Map Stashes');
  assert.equal((islandHtml.match(/class="studio-category-pill/g) || []).length, 2, 'Island & Companions shows 2 subtype pills');

  setStudioCategoryForTest('gear');
});

check('Map Stashes shows Active: Map Stashes (never WORLD_STASH) and accurate description without Bedtime Switch', () => {
  setStudioCategoryForTest('world_stash');
  const html = renderParentStudioContent();
  assert.match(html, /Active:\s*<b[^>]*>Map Stashes<\/b>/, 'active status header shows Active: Map Stashes');
  assert.ok(html.includes('Quick Sparks (Map Stashes):'), 'Quick Sparks shows human-readable Map Stashes label');
  assert.ok(!html.includes('WORLD_STASH'), 'never displays raw WORLD_STASH string');
  assert.ok(!/Bedtime Switch/i.test(html), 'never advertises nonexistent Bedtime Switch');
  assert.ok(
    /landmarks/i.test(html) && /streak/i.test(html),
    'description mentions landmarks and streak crates'
  );
  setStudioCategoryForTest('gear');
});

check('Published header counter sums all 8 collections and increments immediately for pet eggs and map stashes', () => {
  setStudioCategoryForTest('gear');
  const extractPublishedCount = (html) => {
    const m = html.match(/id="studio-published-count"[^>]*>\s*(\d+)\s+Published/i);
    assert.ok(m, 'renders #studio-published-count badge');
    return Number(m[1]);
  };

  const before = extractPublishedCount(renderParentStudioContent());

  // Publish a pet egg
  store.addCustomAIPet(
    { id: 'verify_egg_pet_1', name: 'Comet Hatchling', archetype: 'dragon' },
    'magic_egg'
  );
  const afterPetEgg = extractPublishedCount(renderParentStudioContent());
  assert.equal(afterPetEgg, before + 1, `publishing a pet egg increments Published (${before} -> ${afterPetEgg})`);

  // Publish a map stash chest
  store.placeParentWorldChest({
    id: 'verify_stash_chest_1',
    title: 'Starlight Streak Crate',
    description: 'Unlock with a 3-day streak',
    rewardCoins: 75,
    rewardSparks: 25,
    requiredStreak: 3,
    biomeId: 'whispering_meadows',
    coordinates: { x: 4, y: 2, z: 4 }
  });
  const afterChest = extractPublishedCount(renderParentStudioContent());
  assert.equal(afterChest, before + 2, `publishing a map stash crate increments Published (${afterPetEgg} -> ${afterChest})`);

  // Publish a map landmark
  store.addCustomWorldLandmark({
    id: 'verify_landmark_1',
    name: 'Hero Lookout Fort',
    description: 'Custom fort on the island',
    type: 'fort',
    biomeId: 'whispering_meadows',
    icon: 'fort',
    color: '#06b6d4',
    coordinates: { x: 8, y: 2, z: 8 },
    rewardCoins: 40,
    rewardSparks: 15
  });
  const afterLandmark = extractPublishedCount(renderParentStudioContent());
  assert.equal(afterLandmark, before + 3, `publishing a map landmark increments Published (${afterChest} -> ${afterLandmark})`);
});

check('Default Parent Studio view contains zero banned developer or 3D engine jargon terms', () => {
  setStudioCategoryForTest('gear');
  const html = renderParentStudioContent();
  const bannedTerms = [
    '3D Hybrid Engine',
    'PBR / GLB',
    'Procedural 3D Canvas',
    '3D GLB',
    'Spline 3D Scene Viewer',
    'Socket',
    'Archetype'
  ];
  for (const term of bannedTerms) {
    assert.ok(!html.includes(term), `default Parent Studio HTML must not contain "${term}"`);
  }

  // Verify plain-language labels are present
  assert.ok(html.includes('Parent Reward Studio'), 'shows Parent Reward Studio heading');
  assert.ok(html.includes('Live Preview'), 'shows Live Preview mode button');
  assert.ok(html.includes('AI Picture'), 'shows AI Picture mode button');
  assert.ok(html.includes('Ready-Made 3D Models'), 'shows Ready-Made 3D Models heading');
  assert.ok(html.includes('Wear Slot'), 'shows Wear Slot heading');
  assert.ok(html.includes('Item Style'), 'shows Item Style label');
  assert.ok(html.includes('Custom 3D Scene'), 'shows collapsed Custom 3D Scene disclosure');

  // Verify collapsed disclosure is not open by default
  assert.match(html, /<details id="studio-custom-3d-disclosure"[^>]*>/, 'renders Custom 3D Scene details element');
  assert.doesNotMatch(html, /<details id="studio-custom-3d-disclosure"[^>]*\bopen\b/, 'Custom 3D Scene disclosure is collapsed by default');

  // Verify Pet Style label in pet category
  setStudioCategoryForTest('pet');
  const petHtml = renderParentStudioContent();
  assert.ok(petHtml.includes('Pet Style'), 'shows Pet Style label in pet category');
  assert.ok(!petHtml.includes('Archetype'), 'pet category contains no Archetype label');
  setStudioCategoryForTest('gear');
});

check('TopHeader uses Reward Studio label', () => {
  store.state.activeView = 'parent_studio';
  const headerHtml = renderParentTopHeader();
  assert.ok(headerHtml.includes('Reward Studio'), 'TopHeader shows Reward Studio');
  assert.ok(!headerHtml.includes('3D Studio'), 'TopHeader no longer says 3D Studio');
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed ? 1 : 0);
