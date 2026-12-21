import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import './setup_mock_env.js';

import {
  store,
  KID_AVATARS,
  LEGACY_HERO_AVATAR_URL_MAP,
  migrateLegacyHeroAvatarUrl,
  STORAGE_KEY
} from '../src/state/store.js';
import { renderPortraitFrame } from '../src/utils/portraitFrame.js';
import { renderDancePartyView, setArcadeSegment } from '../src/views/DancePartyView.js';
import { renderPetSelectionModal } from '../src/components/PetSelectionModal.js';
import { renderHeroHQView } from '../src/views/HeroHQView.js';
import { renderLandingAuthModal } from '../src/components/LandingAuthModal.js';
import { renderOnboardingWizardModal } from '../src/components/OnboardingWizardModal.js';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n    ${err.message}`);
    failed++;
  }
}

console.log('\n=== Portrait Framing & Clean Hero Avatar Presets Verification ===');

check('1. renderPortraitFrame enforces rounded-full, overflow-hidden, object-cover, and XSS escaping', () => {
  const html = renderPortraitFrame({
    id: 'test-frame',
    src: 'assets/pets/rex.webp',
    alt: 'Rex "The" <Dino>',
    frameClass: 'w-24 h-24 border-2 border-primary',
    imgClass: 'drop-shadow-md',
    overlayHtml: '<span class="lock-icon">🔒</span>'
  });
  assert.ok(html.includes('id="test-frame"'), 'sets frame id');
  assert.ok(html.includes('rounded-full') && html.includes('overflow-hidden'), 'clips circular container');
  assert.ok(html.includes('object-cover'), 'uses object-cover on portrait img');
  assert.ok(!html.includes('object-contain'), 'does not use object-contain');
  assert.ok(html.includes('alt="Rex &quot;The&quot; &lt;Dino&gt;"'), 'escapes alt attribute');
  assert.ok(html.includes('<span class="lock-icon">🔒</span>'), 'renders optional overlayHtml');
});

check('2. DancePartyView uses clipped circular portrait frames for arcade, treat-catcher, and disco pet actors', () => {
  const src = readFileSync('src/views/DancePartyView.js', 'utf8');
  assert.ok(src.includes("import { renderPortraitFrame } from '../utils/portraitFrame.js'"), 'imports renderPortraitFrame');
  assert.ok(src.includes("id: 'treat-catcher-pet'"), 'treat-catcher-pet uses renderPortraitFrame');
  assert.ok(src.includes("id: 'disco-pet-actor'"), 'disco-pet-actor uses renderPortraitFrame');

  setArcadeSegment('move');
  const html = renderDancePartyView();
  setArcadeSegment('games');
  const actorMatch = html.match(/id="arcade-pet-actor"[\s\S]*?<\/button>/);
  assert.ok(actorMatch, 'renders #arcade-pet-actor');
  assert.ok(actorMatch[0].includes('rounded-full overflow-hidden'), '#arcade-pet-actor frame is clipped');
  assert.ok(actorMatch[0].includes('object-cover'), '#arcade-pet-actor img uses object-cover');
  assert.ok(!actorMatch[0].includes('p-2'), '#arcade-pet-actor omits p-2 padding');
});

check('3. PetSelectionModal renders clipped circular pet rings without object-contain or p-2', () => {
  store.state.petSelectionModal = { isOpen: true, type: 'switch' };
  const html = renderPetSelectionModal();
  assert.ok(html.includes('rounded-full overflow-hidden'), 'PetSelectionModal uses clipped circular frame');
  assert.ok(html.includes('object-cover'), 'PetSelectionModal uses object-cover');
  assert.ok(!html.includes('w-24 h-24 rounded-full bg-surface-container-lowest border-2'), 'legacy unclipped ring removed');
  store.state.petSelectionModal = { isOpen: false, type: 'starter' };
});

check('4. HeroHQView frames companion in glowing medallion, moves rug label below pedestal, and wraps plaques', () => {
  const html = renderHeroHQView();
  const petMatch = html.match(/id="hq-roaming-pet"[\s\S]*?<\/button>/);
  assert.ok(petMatch, 'renders #hq-roaming-pet');
  assert.ok(petMatch[0].includes('rounded-full overflow-hidden'), 'Hero HQ companion uses clipped circular medallion');
  assert.ok(petMatch[0].includes('object-cover'), 'Hero HQ companion uses object-cover');

  const petEndIdx = html.indexOf('</button>', html.indexOf('id="hq-roaming-pet"'));
  const rugIdx = html.indexOf('id="hq-slot-rug"');
  assert.ok(rugIdx > petEndIdx, '#hq-slot-rug renders after #hq-roaming-pet so the rug label sits unobstructed below the pedestal');

  const hqSrc = readFileSync('src/views/HeroHQView.js', 'utf8');
  assert.ok(!hqSrc.includes('max-w-[65px]'), 'removed cramped 65px single-line trophy/weapon plaques');
  assert.ok(!hqSrc.includes('max-w-[68px]'), 'removed cramped 68px single-line gear plaques');
  assert.ok(hqSrc.includes('line-clamp-2 break-words'), 'plaques wrap onto two readable lines');
});

check('5. KID_AVATARS[0..2] point to clean local SVG assets and legacy checkerboard URLs migrate cleanly', () => {
  const expected = [
    { id: 'avatar_dragon', url: 'assets/avatars/dragon-explorer.svg', file: 'public/assets/avatars/dragon-explorer.svg' },
    { id: 'avatar_cyber', url: 'assets/avatars/cyber-scout.svg', file: 'public/assets/avatars/cyber-scout.svg' },
    { id: 'avatar_superpup', url: 'assets/avatars/super-pup.svg', file: 'public/assets/avatars/super-pup.svg' }
  ];
  for (let i = 0; i < expected.length; i++) {
    assert.equal(KID_AVATARS[i].id, expected[i].id);
    assert.equal(KID_AVATARS[i].url, expected[i].url);
    assert.ok(existsSync(expected[i].file), `${expected[i].file} exists`);
    const svg = readFileSync(expected[i].file, 'utf8');
    assert.ok(svg.startsWith('<svg') && svg.includes('</svg>'), `${expected[i].file} is valid SVG`);
  }

  const legacyUrls = Object.keys(LEGACY_HERO_AVATAR_URL_MAP);
  assert.equal(legacyUrls.length, 4, 'tracks all 4 legacy checkerboard URLs (3 external + local webp)');
  assert.equal(migrateLegacyHeroAvatarUrl(legacyUrls[0]), 'assets/avatars/dragon-explorer.svg');
  assert.equal(migrateLegacyHeroAvatarUrl(legacyUrls[1]), 'assets/avatars/cyber-scout.svg');
  assert.equal(migrateLegacyHeroAvatarUrl(legacyUrls[2]), 'assets/avatars/super-pup.svg');
  assert.equal(migrateLegacyHeroAvatarUrl('assets/avatars/dragon-explorer.webp'), 'assets/avatars/dragon-explorer.svg');

  // Verify loadState migrates legacy saved heroes while preserving name, level, and activePetId
  const savedPayload = {
    selectedHero: {
      id: 'hero_legacy_1',
      name: 'Maya',
      level: 7,
      activePetId: '3',
      unlockedPetIds: ['1', '3'],
      avatar: legacyUrls[1]
    },
    heroes: [
      { id: 'hero_legacy_1', name: 'Maya', level: 7, activePetId: '3', unlockedPetIds: ['1', '3'], avatar: legacyUrls[1] },
      { id: 'hero_legacy_2', name: 'Leo', level: 4, activePetId: '2', unlockedPetIds: ['2'], avatar: legacyUrls[2] }
    ]
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(savedPayload));
  const reloaded = store.loadState();
  assert.equal(reloaded.selectedHero.avatar, 'assets/avatars/cyber-scout.svg', 'selectedHero avatar migrated');
  assert.equal(reloaded.selectedHero.name, 'Maya', 'selectedHero name preserved');
  assert.equal(reloaded.selectedHero.level, 7, 'selectedHero level preserved');
  assert.equal(reloaded.selectedHero.activePetId, '3', 'selectedHero activePetId preserved');
  assert.equal(reloaded.heroes[0].avatar, 'assets/avatars/cyber-scout.svg', 'heroes[0] avatar migrated');
  assert.equal(reloaded.heroes[1].avatar, 'assets/avatars/super-pup.svg', 'heroes[1] avatar migrated');
  assert.equal(reloaded.heroes[1].name, 'Leo', 'heroes[1] name preserved');
  assert.equal(reloaded.heroes[1].level, 4, 'heroes[1] level preserved');
  assert.equal(reloaded.heroes[1].activePetId, '2', 'heroes[1] activePetId preserved');
});

check('6. LandingAuthModal feature subtitles omit truncate and OnboardingWizardModal placeholder fits mobile', () => {
  store.state.isAuthenticated = false;
  store.state.isHouseholdConfigured = false;
  store.state.householdSetupStep = 'auth';
  const landingHtml = renderLandingAuthModal();
  for (const copy of [
    'No stranger data. Your family habits stay private.',
    "Parents' phones and kids' tablets update together.",
    '2-minute AR tooth timer, chore bounties & dino workouts.'
  ]) {
    const idx = landingHtml.indexOf(copy);
    assert.ok(idx !== -1, `Landing modal renders "${copy}"`);
    const tagStart = landingHtml.lastIndexOf('<span', idx);
    const openTag = landingHtml.slice(tagStart, idx);
    assert.ok(!openTag.includes('truncate'), `Landing subtitle "${copy}" must not apply truncate`);
  }

  localStorage.clear();
  store.loadState();
  const onboardingHtml = renderOnboardingWizardModal();
  const placeholderMatch = onboardingHtml.match(/id="onboarding-hero-name-input"[\s\S]*?placeholder="([^"]+)"/);
  assert.ok(placeholderMatch, 'Onboarding Hero Name input has placeholder');
  assert.ok(placeholderMatch[1].length <= 24, `Hero Name placeholder "${placeholderMatch[1]}" is short enough for 390px screens`);
});

console.log(`\n=== Results: ${passed} passed, ${failed} failed ===\n`);
process.exit(failed > 0 ? 1 : 0);
