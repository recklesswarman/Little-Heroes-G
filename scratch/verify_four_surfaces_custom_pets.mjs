/**
 * Verification for wiring all four client surfaces to petProfileResolver,
 * customPetsForHero, and createPetSpriteCache:
 * 1. storyAudioService.kokoroVoiceForPet resolves all 5 custom pet archetypes
 *    (plus aliases), preserves built-ins 1-24, and falls back to af_heart.
 * 2. voiceService.normalizePetKey and isRexPersonaActiveFor stay isolated from
 *    dino-archetype custom pets.
 * 3. WorkoutHeroDuoCanvas.renderDinoCoach resolves custom pets via resolveUnifiedPet,
 *    loads only sanitized avatars via createPetSpriteCache, and draws custom color
 *    and emoji fallback when no image is ready.
 * 4. DancePartyView initMemoryGame includes eligible custom pets, excludes custom pets
 *    targeted to another child profile, escapes names, and renders a safe emoji badge
 *    when a custom pet has no avatar or an unsafe URL.
 * 5. PetSanctuaryCanvas preloadPetSprites & renderCreatureMesh preload sanitized custom
 *    pet avatars, reject unsafe URLs, pick up newly created custom pets on later mounts,
 *    and draw preloaded custom avatars on the first frame.
 *
 * Run: node scratch/verify_four_surfaces_custom_pets.mjs
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { store, STORAGE_KEY } from '../src/state/store.js';
import { PETS_DATABASE } from '../src/data/petsData.js';
import {
  kokoroVoiceForPet,
  PET_KOKORO_VOICES,
  DEFAULT_STORY_VOICE
} from '../src/services/storyAudioService.js';
import {
  normalizePetKey,
  getCompanionVoiceParams,
  COMPANION_VOICE_PROFILES
} from '../src/services/voiceService.js';
import { WorkoutHeroDuoCanvas } from '../src/components/WorkoutHeroDuoCanvas.js';
import {
  buildMemoryMatchPool,
  initMemoryGame,
  getMemoryMatchCards,
  renderMemoryMatchCard
} from '../src/views/DancePartyView.js';
import {
  preloadPetSprites,
  PetSanctuaryCanvas
} from '../src/components/PetSanctuaryCanvas.js';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('🧪 Four-Surface Custom Pet Wiring Verification\n');

localStorage.removeItem(STORAGE_KEY);
store.loadState();

const SAFE_SVG_A = 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Ccircle%20r%3D%228%22%2F%3E%3C%2Fsvg%3E';
const SAFE_SVG_B = 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Crect%20width%3D%228%22%20height%3D%228%22%2F%3E%3C%2Fsvg%3E';

const CUSTOM_AQUATIC = {
  id: 'custom_aquatic_1',
  name: 'Coral Fin',
  archetype: 'aquatic',
  color: '#00d2d3',
  emoji: '🐬',
  avatar: SAFE_SVG_A,
  targetChildProfile: 'all',
  isCustom: true
};
const CUSTOM_MYSTIC = {
  id: 'custom_mystic_1',
  name: 'Ember Wing',
  archetype: 'mystic',
  color: '#f39c12',
  emoji: '🐉',
  avatar: '',
  targetChildProfile: 'all',
  isCustom: true
};
const CUSTOM_BEAST = {
  id: 'custom_beast_1',
  name: 'Honey Paw',
  archetype: 'beast',
  color: '#e17055',
  emoji: '🐻',
  avatar: 'https://example.com/honey-paw.webp',
  targetChildProfile: 'all',
  isCustom: true
};
const CUSTOM_MECH = {
  id: 'custom_mech_1',
  name: 'Volt Bot',
  archetype: 'mech',
  color: '#38bdf8',
  emoji: '🤖',
  avatar: SAFE_SVG_A,
  targetChildProfile: 'all',
  isCustom: true
};
const CUSTOM_DINO = {
  id: 'custom_dino_1',
  name: 'Spike Junior',
  archetype: 'dino',
  color: '#10b981',
  emoji: '🦕',
  avatar: SAFE_SVG_A,
  targetChildProfile: 'all',
  isCustom: true
};
const CUSTOM_XSS = {
  id: 'custom_xss_1',
  name: '<img src=x onerror=alert(1)>Zap',
  archetype: 'beast',
  color: 'not-a-color',
  emoji: '🦊',
  avatar: 'javascript:alert(1)',
  targetChildProfile: 'all',
  isCustom: true
};
const CUSTOM_OTHER_HERO = {
  id: 'custom_other_hero_1',
  name: 'Secret Sibling Pet',
  archetype: 'aquatic',
  color: '#0ea5e9',
  emoji: '🐳',
  avatar: SAFE_SVG_A,
  targetChildProfile: 'hero_other_999',
  isCustom: true
};

// Seed customPets slice directly so empty/unsafe avatars are preserved as-is for testing
store.getState().customPets = [
  CUSTOM_AQUATIC,
  CUSTOM_MYSTIC,
  CUSTOM_BEAST,
  CUSTOM_MECH,
  CUSTOM_DINO,
  CUSTOM_XSS,
  CUSTOM_OTHER_HERO
];

// ---------------------------------------------------------------------------
// 1. Kokoro voice mapping for custom pets & built-ins
// ---------------------------------------------------------------------------
check('1. kokoroVoiceForPet maps all 5 custom pet archetypes and preserves built-ins and fallback', () => {
  assert.equal(kokoroVoiceForPet(CUSTOM_AQUATIC.id), PET_KOKORO_VOICES.aqua);
  assert.equal(kokoroVoiceForPet(CUSTOM_MYSTIC.id), PET_KOKORO_VOICES.luna);
  assert.equal(kokoroVoiceForPet(CUSTOM_BEAST.id), PET_KOKORO_VOICES.barnaby);
  assert.equal(kokoroVoiceForPet(CUSTOM_MECH.id), PET_KOKORO_VOICES.cosmo);
  assert.equal(kokoroVoiceForPet(CUSTOM_DINO.id), PET_KOKORO_VOICES.rex);

  // Built-in IDs 1..24 preserved
  for (let id = 1; id <= 24; id++) {
    const key = normalizePetKey(String(id));
    assert.equal(kokoroVoiceForPet(String(id)), PET_KOKORO_VOICES[key]);
  }

  // Unknown / empty falls back to DEFAULT_STORY_VOICE (af_heart)
  assert.equal(kokoroVoiceForPet('nonexistent_custom_id'), DEFAULT_STORY_VOICE);
  assert.equal(kokoroVoiceForPet(''), DEFAULT_STORY_VOICE);
  assert.equal(kokoroVoiceForPet(null), DEFAULT_STORY_VOICE);

  // No circular import on store.js in storyAudioService.js
  const storyAudioSrc = readFileSync('src/services/storyAudioService.js', 'utf8');
  assert.ok(!storyAudioSrc.includes('../state/store.js'), 'storyAudioService.js must not import store.js');
});

// ---------------------------------------------------------------------------
// 2. normalizePetKey and isRexPersonaActiveFor stay isolated from custom dino pets
// ---------------------------------------------------------------------------
check('2. normalizePetKey and Rex persona remain isolated from dino-archetype custom pets', () => {
  // normalizePetKey must NOT map custom dino pet ID to 'rex'
  assert.equal(normalizePetKey(CUSTOM_DINO.id), CUSTOM_DINO.id);
  assert.notEqual(normalizePetKey(CUSTOM_DINO.id), 'rex');

  // Set a non-default Rex persona in store and verify custom dino pet does not inherit it
  const prevSettings = { ...(store.getState().parentSettings || {}) };
  try {
    store.getState().parentSettings = {
      ...prevSettings,
      rexVoicePersona: 'calm_storyteller'
    };
    const dinoParams = getCompanionVoiceParams(CUSTOM_DINO.id);
    assert.equal(dinoParams.isCustom, true);
    assert.equal(dinoParams.pitch, COMPANION_VOICE_PROFILES.rex.pitch);
    assert.equal(dinoParams.rate, COMPANION_VOICE_PROFILES.rex.rate);
  } finally {
    store.getState().parentSettings = prevSettings;
  }
});

// ---------------------------------------------------------------------------
// 3. WorkoutHeroDuoCanvas.renderDinoCoach resolves custom pets & sanitizes sprites
// ---------------------------------------------------------------------------
function makeMockCtx() {
  const ops = [];
  return {
    ops,
    fillStyle: '',
    strokeStyle: '',
    font: '',
    textAlign: '',
    globalAlpha: 1,
    shadowColor: '',
    shadowBlur: 0,
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    scale() {},
    beginPath() {},
    arc(x, y, r) { ops.push({ type: 'arc', fillStyle: this.fillStyle, x, y, r }); },
    ellipse() {},
    fill() { ops.push({ type: 'fill', fillStyle: this.fillStyle }); },
    fillText(text, x, y) { ops.push({ type: 'fillText', text, x, y }); },
    drawImage(img, x, y, w, h) { ops.push({ type: 'drawImage', img, x, y, w, h }); },
    clearRect() {},
    fillRect() {}
  };
}

check('3. WorkoutHeroDuoCanvas.renderDinoCoach uses resolveUnifiedPet and createPetSpriteCache', () => {
  const createdImages = [];
  const createImage = () => {
    const img = { complete: false, naturalWidth: 0, src: '', onload: null, onerror: null };
    createdImages.push(img);
    return img;
  };
  const container = { innerHTML: '', appendChild() {}, getBoundingClientRect: () => ({ width: 640, height: 360 }) };
  const canvas = new WorkoutHeroDuoCanvas(container, {
    coachId: CUSTOM_AQUATIC.id,
    initialPaused: true,
    createImage
  });

  // First frame before image loads: triggers sprite load with sanitized custom avatar and draws fallback
  const ctx1 = makeMockCtx();
  canvas.renderDinoCoach(ctx1, 160, 280);
  assert.equal(createdImages.length, 1);
  assert.equal(createdImages[0].src, SAFE_SVG_A);
  assert.ok(ctx1.ops.some((op) => op.type === 'fill' && op.fillStyle === CUSTOM_AQUATIC.color), 'draws custom pet color');
  assert.ok(ctx1.ops.some((op) => op.type === 'fillText' && op.text === CUSTOM_AQUATIC.emoji), 'draws custom pet emoji');
  assert.ok(!ctx1.ops.some((op) => op.type === 'fillText' && op.text === '🦖'), 'must not fall back to Rex emoji');

  // Once image loads, draws the custom pet sprite
  createdImages[0].complete = true;
  createdImages[0].naturalWidth = 128;
  createdImages[0].onload();
  const ctx2 = makeMockCtx();
  canvas.renderDinoCoach(ctx2, 160, 280);
  assert.ok(ctx2.ops.some((op) => op.type === 'drawImage' && op.img === createdImages[0]), 'draws loaded custom sprite');

  // Unsafe avatar URL must be rejected by createPetSpriteCache (no Image created, falls back to emoji/color)
  const beforeUnsafe = createdImages.length;
  canvas.coachId = CUSTOM_XSS.id;
  const ctx3 = makeMockCtx();
  canvas.renderDinoCoach(ctx3, 160, 280);
  assert.equal(createdImages.length, beforeUnsafe, 'must not create Image for unsafe javascript: URL');
  assert.ok(ctx3.ops.some((op) => op.type === 'fillText' && op.text === CUSTOM_XSS.emoji), 'draws custom emoji fallback');
  assert.ok(ctx3.ops.some((op) => op.type === 'fill' && op.fillStyle === '#2ecc71'), 'sanitizes invalid hex color');

  canvas.destroy();
});

// ---------------------------------------------------------------------------
// 4. DancePartyView Memory Match includes eligible custom pets & escapes safely
// ---------------------------------------------------------------------------
check('4. DancePartyView initMemoryGame includes eligible custom pets and excludes other-hero pets', () => {
  const hero = { id: 'hero_active_1', name: 'Leo', age: 6, unlockedPetIds: ['1'] };
  const pool = buildMemoryMatchPool(hero);
  const poolIds = new Set(pool.map((p) => String(p.id)));

  // Built-in pets + eligible custom pets included
  assert.ok(poolIds.has('1'), 'built-in Rex included');
  assert.ok(poolIds.has(CUSTOM_AQUATIC.id), 'all-hero custom pet included');
  assert.ok(poolIds.has(CUSTOM_MYSTIC.id), 'no-avatar custom pet included');
  assert.ok(!poolIds.has(CUSTOM_OTHER_HERO.id), 'custom pet targeted to another child profile excluded');

  // Verify initMemoryGame builds pairs with sanitized avatars by forcing custom pets to front of shuffle
  const origRandom = Math.random;
  try {
    // Sort comparator `() => Math.random() - 0.5`: returning 0.99 keeps order, 0.01 reverses order.
    // Reversing puts custom pets (appended after PETS_DATABASE) at the front!
    Math.random = () => 0.01;
    initMemoryGame(hero);
  } finally {
    Math.random = origRandom;
  }

  const cards = getMemoryMatchCards();
  assert.ok(cards.length >= 6, 'memory deck created');
  const cardIds = new Set(cards.map((c) => String(c.id)));
  assert.ok(!cardIds.has(CUSTOM_OTHER_HERO.id), 'deck excludes other-hero custom pet');

  // Verify no-avatar and XSS cards render safely with escaped name and emoji badge fallback
  const noAvatarHtml = renderMemoryMatchCard({
    id: CUSTOM_MYSTIC.id,
    name: CUSTOM_MYSTIC.name,
    img: '',
    emoji: CUSTOM_MYSTIC.emoji,
    color: CUSTOM_MYSTIC.color,
    isCustom: true
  }, 0, true);
  assert.ok(!noAvatarHtml.includes('<img'), 'no-avatar custom card renders emoji badge instead of broken <img>');
  assert.ok(noAvatarHtml.includes(CUSTOM_MYSTIC.emoji), 'emoji badge displays custom pet emoji');
  assert.ok(noAvatarHtml.includes(CUSTOM_MYSTIC.color), 'emoji badge uses custom pet color');

  const xssHtml = renderMemoryMatchCard({
    id: CUSTOM_XSS.id,
    name: CUSTOM_XSS.name,
    img: CUSTOM_XSS.avatar,
    emoji: CUSTOM_XSS.emoji,
    color: CUSTOM_XSS.color,
    isCustom: true
  }, 1, true);
  assert.ok(!xssHtml.includes('<img src=x'), 'XSS name is HTML-escaped');
  assert.ok(!xssHtml.includes('javascript:alert(1)'), 'unsafe avatar URL is stripped');
  assert.ok(xssHtml.includes('&lt;img src=x onerror=alert(1)&gt;Zap'), 'escaped name rendered');
  assert.ok(xssHtml.includes(CUSTOM_XSS.emoji), 'falls back to emoji badge for unsafe avatar');
});

// ---------------------------------------------------------------------------
// 5. PetSanctuaryCanvas preloads sanitized custom avatars & picks up new ones
// ---------------------------------------------------------------------------
check('5. PetSanctuaryCanvas preloadPetSprites caches sanitized custom avatars and picks up new pets', () => {
  const RealImage = globalThis.Image;
  const made = [];
  globalThis.Image = class MockImg {
    constructor() {
      this.complete = true;
      this.naturalWidth = 128;
      this._src = '';
      made.push(this);
    }
    set src(v) { this._src = v; }
    get src() { return this._src; }
  };

  try {
    preloadPetSprites();
    const srcsAfterFirst = made.map((i) => i.src);
    assert.ok(srcsAfterFirst.includes(SAFE_SVG_A), 'preloads sanitized custom SVG avatar');
    assert.ok(srcsAfterFirst.includes(CUSTOM_BEAST.avatar), 'preloads sanitized custom HTTPS avatar');
    assert.ok(!srcsAfterFirst.includes('javascript:alert(1)'), 'never preloads unsafe javascript: avatar');
    assert.ok(srcsAfterFirst.filter((s) => /assets\/pets\/.*\.webp$/.test(s)).length >= PETS_DATABASE.length, 'still preloads built-in catalog');

    // Calling again with no new custom pets does not duplicate Image loads
    const countBeforeRepeat = made.length;
    preloadPetSprites();
    assert.equal(made.length, countBeforeRepeat, 'no duplicate loads when no new custom pets exist');

    // Adding a newly created custom pet after first mount is picked up on next preloadPetSprites()
    const NEW_CUSTOM_PET = {
      id: 'custom_late_created',
      name: 'Nova Pup',
      archetype: 'mystic',
      color: '#f59e0b',
      emoji: '🌟',
      avatar: SAFE_SVG_B,
      isCustom: true
    };
    store.getState().customPets.push(NEW_CUSTOM_PET);
    preloadPetSprites();
    assert.equal(made.length, countBeforeRepeat + 1, 'picks up newly created custom pet on later mount');
    assert.equal(made[made.length - 1].src, SAFE_SVG_B);

    // renderCreatureMesh uses preloaded custom avatar on first frame without creating a new Image
    const beforeRenderCount = made.length;
    const mockSanctuary = Object.create(PetSanctuaryCanvas.prototype);
    mockSanctuary.petHeadRot = 0;
    const ctxReady = makeMockCtx();
    mockSanctuary.renderCreatureMesh(ctxReady, NEW_CUSTOM_PET, 'mystic');
    assert.equal(made.length, beforeRenderCount, 'uses cached sprite without extra Image creation');
    assert.ok(ctxReady.ops.some((op) => op.type === 'drawImage' && op.img.src === SAFE_SVG_B), 'draws preloaded custom avatar on first frame');

    // renderCreatureMesh rejects unsafe custom avatar and renders placeholder instead
    const ctxUnsafe = makeMockCtx();
    mockSanctuary.renderCreatureMesh(ctxUnsafe, CUSTOM_XSS, 'beast');
    assert.equal(made.length, beforeRenderCount, 'never creates Image for unsafe custom avatar');
    assert.ok(!ctxUnsafe.ops.some((op) => op.type === 'drawImage'), 'does not draw unsafe avatar');
    assert.ok(ctxUnsafe.ops.some((op) => op.type === 'fillText' && op.text === CUSTOM_XSS.emoji), 'draws emoji placeholder');
  } finally {
    globalThis.Image = RealImage;
  }
});

console.log(`\nResults: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
