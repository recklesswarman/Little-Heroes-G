/**
 * Comprehensive verification for Unified Custom Pet Profile Resolver across client surfaces:
 * 1. Shared resolver module (src/state/petProfileResolver.js) & archetype normalization
 * 2. Skeletal face profile, sprite cache custom avatar loading, and procedural color fallback
 * 3. LiveRexWidget & PetSkeletalFaceViewer custom pet rendering & aria-label escaping
 * 4. 3D pet & Dance3DViewer archetype/color matching and custom fallback graphic
 * 5. VoiceService archetype-matched voice parameters & customVoiceLines blending
 * 6. SettingsTabPanel Bedtime Storybook Narrator Voice picker & PetSanctuaryView archetype tabs/counts
 * 7. assignedHabit synergy bonus on habit/task completion
 * 8. Backward compatibility with built-in pets & XSS/URL sanitization
 *
 * Run: node scratch/verify_custom_pet_profile_resolver.mjs
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store, STORAGE_KEY } from '../src/state/store.js';
import { PETS_DATABASE, getPetArchetype } from '../src/data/petsData.js';
import {
  normalizePetArchetype,
  resolveCustomPet,
  buildCustomPetFaceProfile,
  buildCustomPet3DProfile,
  getCustomPetVoiceKey,
  evaluateCustomPetHabitSynergy,
  sanitizeAvatarUrl
} from '../src/state/petProfileResolver.js';
import { createPetSpriteCache } from '../src/utils/petCanvasRendering.js';
import { getPetFaceProfile, PET_FACE_PROFILES } from '../src/services/petSkeletalFaceService.js';
import { getPet3DProfile, PETS_3D_CATALOG } from '../src/services/pet3DService.js';
import { getCompanionVoiceParams, COMPANION_VOICE_PROFILES } from '../src/services/voiceService.js';
import { renderPetSkeletalFaceViewer } from '../src/components/PetSkeletalFaceViewer.js';
import { renderLiveRexWidget } from '../src/components/LiveRexWidget.js';
import { renderDance3DViewer } from '../src/components/Dance3DViewer.js';
import { renderParentPortalView, setActiveAdminTab } from '../src/views/ParentPortalView.js';
import { setActiveSettingsSection } from '../src/views/SettingsTabPanel.js';
import { renderPetSanctuaryView } from '../src/views/PetSanctuaryView.js';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}\n     ${err.message}`);
  }
}

console.log('🧪 Unified Custom Pet Profile Resolver Verification\n');

localStorage.removeItem(STORAGE_KEY);
store.loadState();

const AQUA_CUSTOM_ID = 'parent_pet_starlight_fin';
const DRAGON_CUSTOM_ID = 'parent_pet_ember_wing';
const ROBOT_CUSTOM_ID = 'parent_pet_byte_bot';
const XSS_CUSTOM_ID = 'parent_pet_xss_guard';

const SAFE_AVATAR = 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3C%2Fsvg%3E';

store.addCustomAIPet({
  id: AQUA_CUSTOM_ID,
  name: 'Starlight Fin',
  archetype: 'aquatic',
  primaryColor: '#00d2d3',
  accentColor: '#fbbf24',
  avatar: SAFE_AVATAR,
  assignedHabit: 'brush_teeth',
  habitBonus: '+25% Coins on Daily Routine',
  customVoiceLines: [
    'Splashy cheer! Brush those pearly whites, Hero!',
    'Drift off on gentle starlight waves, little hero...'
  ]
}, 'instant');

store.addCustomAIPet({
  id: DRAGON_CUSTOM_ID,
  name: 'Ember Wing',
  archetype: 'dragon',
  primaryColor: '#f97316',
  accentColor: '#facc15',
  avatar: '',
  assignedHabit: 'reading'
}, 'instant');

store.addCustomAIPet({
  id: ROBOT_CUSTOM_ID,
  name: 'Byte Bot',
  archetype: 'robot',
  primaryColor: '#38bdf8',
  accentColor: '#10b981',
  avatar: SAFE_AVATAR,
  assignedHabit: 'chores'
}, 'instant');

store.addCustomAIPet({
  id: XSS_CUSTOM_ID,
  name: '<img src=x onerror=alert(1)>Zap',
  archetype: 'beast',
  primaryColor: 'not-a-color',
  accentColor: 'javascript:alert(1)',
  avatar: 'javascript:alert(1)',
  customVoiceLines: ['<b>Hello</b> hero!']
}, 'instant');

const equipPet = (petId) => {
  const s = store.getState();
  s.selectedHero.activePetId = petId;
  const h = s.heroes.find((x) => String(x.id) === String(s.selectedHero.id));
  if (h) h.activePetId = petId;
};

check('1. Archetype normalization maps dragon->mystic and robot->mech across resolver and petsData', () => {
  assert.equal(normalizePetArchetype('dragon'), 'mystic');
  assert.equal(normalizePetArchetype('robot'), 'mech');
  assert.equal(normalizePetArchetype('aquatic'), 'aquatic');
  assert.equal(normalizePetArchetype('beast'), 'beast');
  assert.equal(normalizePetArchetype('dino'), 'dino');
  assert.equal(getPetArchetype({ archetype: 'dragon' }).id, 'mystic');
  assert.equal(getPetArchetype({ archetype: 'robot' }).id, 'mech');
});

check('2. Resolver resolves state.customPets ahead of PETS_DATABASE and preserves built-ins', () => {
  const custom = resolveCustomPet(AQUA_CUSTOM_ID);
  assert.ok(custom && custom.name === 'Starlight Fin');
  assert.equal(resolveCustomPet('1'), null);
  assert.equal(resolveCustomPet('rex'), null);
  assert.equal(getPetFaceProfile('rex').id, PET_FACE_PROFILES.rex.id);
  assert.equal(getPetFaceProfile('aqua').id, PET_FACE_PROFILES.aqua.id);
  assert.equal(getPet3DProfile('rex').id, PETS_3D_CATALOG.rex.id);
  assert.equal(getPet3DProfile('bella').id, PETS_3D_CATALOG.bella.id);
});

check('3. Skeletal face profile & sprite cache load custom pet avatar directly and fall back cleanly', () => {
  const faceProfile = getPetFaceProfile(AQUA_CUSTOM_ID);
  assert.equal(faceProfile.isCustom, true);
  assert.equal(faceProfile.name, 'Starlight Fin');
  assert.equal(faceProfile.baseColor, '#00d2d3');
  assert.equal(faceProfile.crestColor, '#fbbf24');
  assert.equal(faceProfile.earType, 'finlets');
  assert.equal(faceProfile.avatar, SAFE_AVATAR);

  // Sprite cache loads custom avatar directly
  let createdImg = null;
  const cache = createPetSpriteCache({
    createImage: () => {
      createdImg = { complete: false, naturalWidth: 0, src: '' };
      return createdImg;
    }
  });
  cache.getReadySprite(AQUA_CUSTOM_ID, faceProfile.id, faceProfile.avatar);
  assert.equal(cache.currentSrc, SAFE_AVATAR);
  createdImg.complete = true;
  createdImg.naturalWidth = 128;
  createdImg.onload();
  assert.equal(cache.getReadySprite(AQUA_CUSTOM_ID, faceProfile.id, faceProfile.avatar), createdImg);

  // Missing/unsafe custom avatar returns null (does NOT fall back to assets/pets/rex.webp)
  const emptyCache = createPetSpriteCache({ createImage: () => ({}) });
  assert.equal(emptyCache.getReadySprite(DRAGON_CUSTOM_ID, DRAGON_CUSTOM_ID, ''), null);
  assert.equal(emptyCache.currentSrc, null);
  assert.equal(sanitizeAvatarUrl('javascript:alert(1)'), '');
});

check('4. LiveRexWidget and PetSkeletalFaceViewer render custom pet name and escape unsafe HTML', () => {
  equipPet(AQUA_CUSTOM_ID);
  const widgetHtml = renderLiveRexWidget();
  assert.ok(widgetHtml.includes('aria-label="Tap Starlight Fin for a hero cheer"'));
  assert.ok(widgetHtml.includes('aria-label="Starlight Fin animated face"'));
  assert.ok(widgetHtml.includes(`data-pet-id="${AQUA_CUSTOM_ID}"`));

  const xssHtml = renderPetSkeletalFaceViewer({ petId: XSS_CUSTOM_ID });
  assert.ok(!xssHtml.includes('<img src=x'), 'Unsafe HTML in custom pet name must be stripped/escaped');
});

check('5. 3D pet profile and Dance3DViewer recolor custom pets and replace hardcoded T-Rex fallback', () => {
  const profile3D = getPet3DProfile(AQUA_CUSTOM_ID);
  assert.equal(profile3D.isCustom, true);
  assert.equal(profile3D.archetype, 'aquatic');
  assert.equal(profile3D.baseColor, '#00d2d3');
  assert.equal(profile3D.accentColor, '#fbbf24');

  const danceHtml = renderDance3DViewer({ petId: AQUA_CUSTOM_ID });
  assert.ok(danceHtml.includes(`data-pet-id="${AQUA_CUSTOM_ID}"`));
  const fallbackMatch = danceHtml.match(/id="dance-coach-3d-canvas-fallback"[\s\S]*?<\/div>/);
  assert.ok(fallbackMatch, 'Fallback container should exist');
  assert.ok(fallbackMatch[0].includes(SAFE_AVATAR), 'Dance3DViewer fallback should render custom pet avatar');
  assert.ok(!fallbackMatch[0].includes('🦖'), 'Dance3DViewer fallback must not hardcode T-Rex for custom pets');

  const xssDanceHtml = renderDance3DViewer({ petId: XSS_CUSTOM_ID });
  assert.ok(!xssDanceHtml.includes('javascript:alert(1)'), 'Unsafe avatar URL must not render in Dance3DViewer');
});

check('6. VoiceService maps custom pets by normalized archetype to non-Rex voice profiles', () => {
  const aquaVoice = getCompanionVoiceParams(AQUA_CUSTOM_ID);
  assert.equal(aquaVoice.isCustom, true);
  assert.equal(aquaVoice.pitch, COMPANION_VOICE_PROFILES.aqua.pitch);
  assert.equal(aquaVoice.voicePersona, COMPANION_VOICE_PROFILES.aqua.voicePersona);
  assert.notEqual(aquaVoice.voicePersona, COMPANION_VOICE_PROFILES.rex.voicePersona);

  const dragonVoice = getCompanionVoiceParams(DRAGON_CUSTOM_ID);
  assert.equal(dragonVoice.archetype, 'mystic');
  assert.equal(dragonVoice.voicePersona, COMPANION_VOICE_PROFILES.luna.voicePersona);

  const robotVoice = getCompanionVoiceParams(ROBOT_CUSTOM_ID);
  assert.equal(robotVoice.archetype, 'mech');
  assert.equal(robotVoice.voicePersona, COMPANION_VOICE_PROFILES.cosmo.voicePersona);

  // Built-in voices remain unchanged
  assert.equal(getCompanionVoiceParams('1').voicePersona, COMPANION_VOICE_PROFILES.rex.voicePersona);
  assert.equal(getCompanionVoiceParams('aqua').voicePersona, COMPANION_VOICE_PROFILES.aqua.voicePersona);
});

check('7. pickRandomCompanionPhrase blends customVoiceLines into taps and bedtime prompts', () => {
  equipPet(AQUA_CUSTOM_ID);
  const bedtimePicked = store.pickRandomCompanionPhrase({ category: 'bedtime' });
  assert.equal(bedtimePicked.text, 'Drift off on gentle starlight waves, little hero...');

  // Deterministically verify custom cheer line is in the candidate pool (index 0)
  store._recentCompanionPhraseIds = [];
  const origRandom = Math.random;
  try {
    Math.random = () => 0;
    const firstPicked = store.pickRandomCompanionPhrase();
    assert.equal(
      firstPicked.text,
      'Splashy cheer! Brush those pearly whites, Hero!',
      'Custom cheer line should be blended into companion phrases'
    );
  } finally {
    Math.random = origRandom;
  }
});

check('8. SettingsTabPanel Bedtime Storybook Narrator Voice picker lists eligible custom pets', () => {
  setActiveAdminTab('settings');
  setActiveSettingsSection('routines');
  const html = renderParentPortalView();
  assert.ok(html.includes(`data-bedtime-voice-pet-id="${AQUA_CUSTOM_ID}"`), 'Aquatic custom pet missing from bedtime narrator picker');
  assert.ok(html.includes('Starlight Fin'), 'Custom pet name missing from bedtime narrator picker');
  assert.ok(html.includes(`data-bedtime-voice-pet-id="${ROBOT_CUSTOM_ID}"`), 'Robot custom pet missing from bedtime narrator picker');
  assert.ok(!html.includes('javascript:alert(1)'), 'Unsafe avatar URL must not appear in SettingsTabPanel');
});

check('9. PetSanctuaryView normalizes custom pet archetypes and updates tab counts accurately', () => {
  equipPet(AQUA_CUSTOM_ID);
  store.getPetSanctuaryState().activeDrawer = 'roster';
  const html = renderPetSanctuaryView();
  assert.ok(html.includes('Aquatic (4)'), 'Aquatic tab count should include Starlight Fin (3 built-in + 1 custom)');
  assert.ok(html.includes('Mystics (6)'), 'Mystics tab count should include dragon custom pet (5 built-in + 1 custom)');
  assert.ok(html.includes('Mechs (3)'), 'Mechs tab count should include robot custom pet (2 built-in + 1 custom)');
  assert.ok(html.includes('Beasts (7)'), 'Beasts tab count should include beast custom pet (6 built-in + 1 custom)');
  assert.ok(html.includes('Parent Crafted'), 'Custom pet card should show Parent Crafted badge');
  assert.ok(html.includes('Brush Teeth · +25% Coins'), 'Custom pet card should show assignedHabit synergy badge');
  store.getPetSanctuaryState().activeDrawer = null;
});

check('10. Completing a habit matching assignedHabit applies custom pet synergy bonus', () => {
  equipPet(AQUA_CUSTOM_ID);
  const customPet = resolveCustomPet(AQUA_CUSTOM_ID);
  const evalMatch = evaluateCustomPetHabitSynergy(customPet, 'morning_brush', 'Brush Teeth', ['morning_brush', 'brush_teeth_am', 'brush_teeth'], 20);
  assert.equal(evalMatch.matched, true);
  assert.equal(evalMatch.bonusCoins, 5);
  assert.equal(evalMatch.petName, 'Starlight Fin');

  const evalMiss = evaluateCustomPetHabitSynergy(customPet, 'make_bed', 'Make Bed', ['make_bed'], 20);
  assert.equal(evalMiss.matched, false);
  assert.equal(evalMiss.bonusCoins, 0);

  // End-to-end store.toggleTaskForest('morning_brush') with Starlight Fin equipped
  const hero = store.getState().selectedHero;
  hero.coins = 100;
  store.state.taskCompletionLogs = [];
  store.state.pendingApprovals = [];
  const task = store.state.taskForest.find((t) => t.id === 'morning_brush');
  assert.ok(task, 'morning_brush task should exist');
  task.completed = false;
  const baseTaskCoins = task.coins || 15;
  const petBuffs = store.getActivePetGearBuffs ? store.getActivePetGearBuffs(AQUA_CUSTOM_ID) : { coin_boost: 0 };
  const expectedGearBonus = petBuffs.coin_boost > 0 ? Math.ceil(baseTaskCoins * (petBuffs.coin_boost / 100)) : 0;
  const expectedSynergy = Math.ceil(baseTaskCoins * 0.25);

  store.toggleTaskForest('morning_brush');
  assert.equal(hero.coins, 100 + baseTaskCoins + expectedGearBonus + expectedSynergy, 'Hero coins should include custom pet habit synergy bonus');
  const latestLog = store.state.taskCompletionLogs[0];
  assert.ok(latestLog.customPetSynergy, 'Completion log should record customPetSynergy');
  assert.equal(latestLog.customPetSynergy.petName, 'Starlight Fin');
  assert.equal(latestLog.customPetSynergy.bonusCoins, expectedSynergy);
});

console.log(`\n${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
process.exit(0);
