import './setup_mock_env.js';
import { escapeHtml } from '../src/utils/escapeHtml.js';
import { store } from '../src/state/store.js';
import { renderHeroHQView, attachHeroHQListeners } from '../src/views/HeroHQView.js';

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    console.log(`  ✅ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${msg}`);
    failed++;
  }
}

console.log('\n🛡️ --- Hero HQ HTML Sink Escaping & Image URL Validation --- 🛡️');

store.init();
const hero = store.getState().selectedHero;
const heroId = hero.id;

// 1. Hydrate cloud-synced custom pets, furniture, weapons, gear, and bosses with canary payloads
const CANARY_PET_ID = 'pet-canary';
const CANARY_BED_EQUIPPED_ID = 'custom_bed_equipped" data-hq-canary="furn-bed-id';
const CANARY_LOUNGE_ID = 'custom_lounge_1" data-hq-canary="furn-lounge-id';
const CANARY_DESK_ID = 'custom_desk_1" data-hq-canary="furn-desk-id';
const CANARY_DECOR_ID = 'custom_decor_1" data-hq-canary="furn-decor-id';
const CANARY_BED_LOCKED_ID = 'custom_bed_grid" data-hq-canary="furn-grid-id';
const CANARY_WEAPON_EQUIPPED_ID = 'custom_wep_1" data-hq-canary="weapon-id';
const CANARY_WEAPON_LOCKED_ID = 'custom_wep_2" data-hq-canary="weapon-locked-id';
const CANARY_GEAR_ID = 'custom_mask_1" data-hq-canary="gear-id';
const CANARY_BOSS_ID = 'custom_boss_1" data-hq-canary="boss-id';
const CANARY_BOSS_CLEANSED_ID = 'custom_boss_2" data-hq-canary="boss-cleansed-id';

store.hydrateFromCloud({
  customPets: [
    {
      id: CANARY_PET_ID,
      key: 'rex" data-hq-canary="pet-key',
      name: 'Rex & Canary',
      shortName: 'Rexy',
      avatar: 'https://example.invalid/pet.png" data-hq-canary="pet-avatar',
      emoji: '<span data-hq-canary="pet-emoji"></span>',
      habitBonus: '<span data-hq-canary="pet-habit-bonus"></span>:details',
      isCustom: true,
      targetChildProfile: 'all'
    }
  ],
  parentCustomFurniture: [
    {
      id: CANARY_BED_EQUIPPED_ID,
      slot: 'bed',
      name: 'Canary Bed',
      desc: 'Comfy bed',
      icon: '<span data-hq-canary="bed-icon"></span>',
      actionPrompt: '<span data-hq-canary="bed-prompt"></span>',
      costCoins: 0
    },
    {
      id: CANARY_LOUNGE_ID,
      slot: 'petLounge',
      name: 'Canary Lounge',
      desc: 'Bouncy lounge',
      icon: '<span data-hq-canary="lounge-icon"></span>',
      actionPrompt: '<span data-hq-canary="lounge-prompt"></span>',
      costCoins: 0
    },
    {
      id: CANARY_DESK_ID,
      slot: 'desk',
      name: 'Canary Desk',
      desc: 'Mission desk',
      icon: '<span data-hq-canary="desk-icon"></span>',
      actionPrompt: '<span data-hq-canary="desk-prompt"></span>',
      costCoins: 0
    },
    {
      id: CANARY_DECOR_ID,
      slot: 'decor',
      name: 'Canary Lamp',
      desc: 'Glow lamp',
      icon: '<span data-hq-canary="decor-icon"></span>',
      costCoins: 0
    },
    {
      id: CANARY_BED_LOCKED_ID,
      slot: 'bed',
      name: 'Locked Grid Bed',
      desc: 'Grid desc',
      icon: '<span data-hq-canary="furn-grid-icon"></span>',
      thumbnail: 'javascript:alert(1)',
      reqLabel: '<span data-hq-canary="furn-grid-req"></span>',
      cost: 999,
      costCoins: 999
    }
  ],
  parentCustomWeapons: [
    {
      id: CANARY_WEAPON_EQUIPPED_ID,
      title: '<span data-hq-canary="weapon-title"></span>',
      description: '<span data-hq-canary="weapon-desc"></span>',
      desc: '<span data-hq-canary="weapon-short-desc"></span>',
      category: 'Weapons',
      icon: '<span data-hq-canary="weapon-icon"></span>',
      statBonus: '<span data-hq-canary="weapon-stat"></span>',
      costCoins: 100
    },
    {
      id: CANARY_WEAPON_LOCKED_ID,
      title: 'Locked Blade',
      description: 'Locked desc',
      category: 'Weapons',
      icon: '⚔️',
      statBonus: '<span data-hq-canary="weapon-locked-stat"></span>',
      costCoins: '<span data-hq-canary="weapon-cost"></span>'
    }
  ],
  parentCustomGear: [
    {
      id: CANARY_GEAR_ID,
      socket: 'masks',
      name: 'Canary Mask',
      icon: '<span data-hq-canary="gear-icon"></span>',
      level: '<span data-hq-canary="gear-level"></span>'
    }
  ],
  parentCustomBosses: [
    {
      id: CANARY_BOSS_ID,
      name: 'Canary Boss',
      avatar: '<span data-hq-canary="boss-avatar"></span>',
      image: 'https://example.invalid/boss.png" data-hq-canary="boss-image',
      cleansedImage: 'https://example.invalid/boss-c.png" data-hq-canary="boss-cleansed-image',
      cleansedAvatar: '<span data-hq-canary="boss-cleansed-avatar"></span>',
      cleansedTitle: 'Sparkly Canary'
    },
    {
      id: CANARY_BOSS_CLEANSED_ID,
      name: 'Defeated Canary Boss',
      avatar: '<span data-hq-canary="boss2-avatar"></span>',
      image: 'javascript:alert(1)',
      cleansedImage: 'javascript:alert(1)',
      cleansedAvatar: '<span data-hq-canary="boss2-cleansed-avatar"></span>',
      cleansedTitle: 'Cleansed Canary'
    }
  ]
});

// Point active pet, equipped furniture, equipped weapon, equipped gear, and defeated boss at our canary records
const state = store.getState();
hero.activePetId = CANARY_PET_ID;
hero.unlockedPetIds = Array.from(new Set([...(hero.unlockedPetIds || []), CANARY_PET_ID]));
hero.inventory = Array.from(new Set([...(hero.inventory || []), CANARY_WEAPON_EQUIPPED_ID]));
if (typeof store.equipHeroWeapon === 'function') {
  store.equipHeroWeapon(CANARY_WEAPON_EQUIPPED_ID);
} else {
  hero.equippedWeaponId = CANARY_WEAPON_EQUIPPED_ID;
  state.equippedHeroWeapon = CANARY_WEAPON_EQUIPPED_ID;
}
state.equippedPetGearMap = { ...(state.equippedPetGearMap || {}), [CANARY_PET_ID]: { masks: CANARY_GEAR_ID } };
hero.equippedPetGearMap = { ...(hero.equippedPetGearMap || {}), [CANARY_PET_ID]: { masks: CANARY_GEAR_ID } };

// Equip canary furniture in all 4 slots, and ensure CANARY_BED_LOCKED_ID is NOT owned so reqLabel + Unlock button render
const hq = store.getHeroHQ ? store.getHeroHQ(heroId) : state.heroHQ;
hq.equippedFurniture = {
  ...(hq.equippedFurniture || {}),
  bed: CANARY_BED_EQUIPPED_ID,
  petLounge: CANARY_LOUNGE_ID,
  desk: CANARY_DESK_ID,
  decor: CANARY_DECOR_ID
};
if (hq.placedFurniture) {
  hq.placedFurniture = { ...hq.equippedFurniture };
}
if (hero.heroHQ) {
  hero.heroHQ.equippedFurniture = { ...hq.equippedFurniture };
  if (hero.heroHQ.placedFurniture) {
    hero.heroHQ.placedFurniture = { ...hq.equippedFurniture };
  }
  if (Array.isArray(hero.heroHQ.unlockedFurnitureIds)) {
    hero.heroHQ.unlockedFurnitureIds = hero.heroHQ.unlockedFurnitureIds.filter((id) => id !== CANARY_BED_LOCKED_ID);
  }
}
state.heroHQ.equippedFurniture = { ...hq.equippedFurniture };
state.heroHQ.unlockedFurnitureIds = (state.heroHQ.unlockedFurnitureIds || []).filter((id) => id !== CANARY_BED_LOCKED_ID);
if (hero.heroHQ) {
  hero.heroHQ.equippedFurniture = { ...hq.equippedFurniture };
  if (hero.heroHQ.placedFurniture) {
    hero.heroHQ.placedFurniture = { ...hq.equippedFurniture };
  }
  if (Array.isArray(hero.heroHQ.unlockedFurnitureIds)) {
    hero.heroHQ.unlockedFurnitureIds = hero.heroHQ.unlockedFurnitureIds.filter((id) => id !== CANARY_BED_LOCKED_ID);
  }
}
const heroEntry = (state.heroes || []).find((h) => h && h.id === heroId);
if (heroEntry && heroEntry !== hero && heroEntry.heroHQ) {
  heroEntry.heroHQ.equippedFurniture = { ...hq.equippedFurniture };
  if (heroEntry.heroHQ.placedFurniture) {
    heroEntry.heroHQ.placedFurniture = { ...hq.equippedFurniture };
  }
  if (heroEntry.heroHQ.unlockedFurnitureIds) {
    heroEntry.heroHQ.unlockedFurnitureIds = heroEntry.heroHQ.unlockedFurnitureIds.filter((id) => id !== CANARY_BED_LOCKED_ID);
  }
}
if (hq.unlockedFurnitureIds) {
  hq.unlockedFurnitureIds = hq.unlockedFurnitureIds.filter((id) => id !== CANARY_BED_LOCKED_ID);
}
if (hero.heroHQ && typeof hero.heroHQ === 'object') {
  hero.heroHQ.equippedFurniture = { ...hq.equippedFurniture };
  if (hero.heroHQ.placedFurniture) {
    hero.heroHQ.placedFurniture = { ...hq.equippedFurniture };
  }
  hero.heroHQ.unlockedFurnitureIds = (hero.heroHQ.unlockedFurnitureIds || []).filter((id) => id !== CANARY_BED_LOCKED_ID);
}
if (state.hqFurnitureOwners && state.hqFurnitureOwners[CANARY_BED_LOCKED_ID]) {
  delete state.hqFurnitureOwners[CANARY_BED_LOCKED_ID];
}

// Mark CANARY_BOSS_CLEANSED_ID as defeated & cleansed so both trophy case and cleanse album render cleansed paths
const col = store.getBossColosseumState();
col.bossesDefeated = Array.from(new Set([...(col.bossesDefeated || []), CANARY_BOSS_CLEANSED_ID]));
hero.cleanseAlbum = {
  ...(hero.cleanseAlbum || {}),
  [CANARY_BOSS_CLEANSED_ID]: { cleansedCount: 2, bestSpeedScrubMs: 12500, bestSpeedScrubMultiplier: 2 }
};
state.cleanseAlbum = { ...(state.cleanseAlbum || {}), ...hero.cleanseAlbum };

// 2. Render base view + redecorate drawer (bed) + all trophies showcase modal + trophy inspect modal + weapon modal
store.setHQRedecorateDrawer(true, 'bed');
const baseAndDrawerHtml = renderHeroHQView();

// Mount and click to open All Trophies Showcase modal
document.body.innerHTML = baseAndDrawerHtml;
attachHeroHQListeners();
const allTrophiesBtn = document.getElementById('hq-view-all-trophies-btn');
assert(Boolean(allTrophiesBtn), 'All Trophies Showcase button exists');
allTrophiesBtn.click();
const showcaseModalHtml = renderHeroHQView();
assert(showcaseModalHtml.includes('id="hq-all-trophies-modal-backdrop"'), 'All Trophies Showcase modal opens');

// Click to open Weapon Modal
document.body.innerHTML = baseAndDrawerHtml;
attachHeroHQListeners();
const weaponPedestalBtn = document.getElementById('hq-weapon-spotlight-pedestal');
assert(Boolean(weaponPedestalBtn), 'Weapon spotlight pedestal button exists');
weaponPedestalBtn.click();
const weaponModalHtml = renderHeroHQView();
assert(weaponModalHtml.includes('id="hq-weapon-modal-backdrop"'), 'Combat Weapon Arsenal modal opens');

// Click to open Trophy Inspect modal
document.body.innerHTML = baseAndDrawerHtml;
attachHeroHQListeners();
const trophyBtn = document.querySelector('[data-inspect-trophy-id]');
assert(Boolean(trophyBtn), 'Featured trophy spotlight button exists');
trophyBtn.click();
const trophyModalHtml = renderHeroHQView();
assert(trophyModalHtml.includes('id="hq-trophy-modal-backdrop"'), 'Trophy Inspect modal opens');

const combinedHtml = [
  baseAndDrawerHtml,
  showcaseModalHtml,
  weaponModalHtml,
  trophyModalHtml
].join('\n');

// 3. Verify zero raw canary tags, zero attribute breakouts, zero javascript: URLs
assert(!combinedHtml.includes('<span data-hq-canary='), 'Combined Hero HQ HTML contains 0 raw <span data-hq-canary= tags');
assert(!combinedHtml.includes('data-hq-canary="'), 'Combined Hero HQ HTML contains 0 raw data-hq-canary= attribute breakouts');
assert(!combinedHtml.includes('javascript:alert(1)'), 'Combined Hero HQ HTML contains 0 javascript: URLs');

// 4. Verify escaped entities ARE rendered (confirming canary items were actually included in the render)
assert(
  baseAndDrawerHtml.includes(escapeHtml('<span data-hq-canary="pet-emoji"></span>')),
  'activePet.emoji is rendered in escaped form'
);
assert(
  baseAndDrawerHtml.includes(escapeHtml('<span data-hq-canary="pet-habit-bonus"></span>')),
  'activePet.habitBonus is rendered in escaped form'
);
assert(
  baseAndDrawerHtml.includes(escapeHtml('<span data-hq-canary="bed-icon"></span>')) &&
  baseAndDrawerHtml.includes(escapeHtml('<span data-hq-canary="bed-prompt"></span>')) &&
  baseAndDrawerHtml.includes(escapeHtml('<span data-hq-canary="lounge-icon"></span>')) &&
  baseAndDrawerHtml.includes(escapeHtml('<span data-hq-canary="lounge-prompt"></span>')) &&
  baseAndDrawerHtml.includes(escapeHtml('<span data-hq-canary="desk-icon"></span>')) &&
  baseAndDrawerHtml.includes(escapeHtml('<span data-hq-canary="desk-prompt"></span>')) &&
  baseAndDrawerHtml.includes(escapeHtml('<span data-hq-canary="decor-icon"></span>')),
  'All 4 furniture slot icons and actionPrompts are rendered in escaped form'
);
assert(
  baseAndDrawerHtml.includes(escapeHtml('<span data-hq-canary="furn-grid-icon"></span>')) &&
  baseAndDrawerHtml.includes(escapeHtml('<span data-hq-canary="furn-grid-req"></span>')) &&
  baseAndDrawerHtml.includes(`data-item-id="${escapeHtml(CANARY_BED_LOCKED_ID)}"`),
  'Redecorate furniture grid escapes icon, reqLabel, and data-item-id (and falls back from unsafe thumbnail)'
);
assert(
  baseAndDrawerHtml.includes(`data-rematch-boss-id="${escapeHtml(CANARY_BOSS_ID)}"`) &&
  baseAndDrawerHtml.includes(`data-boss-id="${escapeHtml(CANARY_BOSS_ID)}"`),
  'Cleanse album escapes boss.id in data-rematch-boss-id and data-boss-id'
);
assert(
  showcaseModalHtml.includes(escapeHtml('<span data-hq-canary="weapon-title"></span>')) &&
  showcaseModalHtml.includes(escapeHtml('<span data-hq-canary="weapon-desc"></span>')) &&
  showcaseModalHtml.includes(escapeHtml('<span data-hq-canary="weapon-icon"></span>')) &&
  showcaseModalHtml.includes(escapeHtml('<span data-hq-canary="boss2-cleansed-avatar"></span>')),
  'All Trophies Showcase modal escapes equippedWeapon fields and defeated boss cleansedAvatar'
);
assert(
  weaponModalHtml.includes(escapeHtml('<span data-hq-canary="weapon-stat"></span>')) &&
  weaponModalHtml.includes(escapeHtml('<span data-hq-canary="weapon-locked-stat"></span>')) &&
  weaponModalHtml.includes(`data-weapon-id="${escapeHtml(CANARY_WEAPON_EQUIPPED_ID)}"`) &&
  weaponModalHtml.includes(`data-weapon-id="${escapeHtml(CANARY_WEAPON_LOCKED_ID)}"`) &&
  weaponModalHtml.includes('Unlock 🪙 50'),
  'Weapon modal escapes statBonus, data-weapon-id, and coerces non-numeric costCoins safely'
);
assert(
  baseAndDrawerHtml.includes('L1') && !baseAndDrawerHtml.includes('gear-level'),
  'Gear slot tile coerces non-numeric item.level to safe fallback 1'
);

// 5. Verify image URL fallbacks when safeImageUrl rejects untrusted pet/boss URLs
assert(
  baseAndDrawerHtml.includes('src="/assets/pets/rex.webp"'),
  'Untrusted pet avatar URL falls back to static /assets/pets/rex.webp'
);
assert(
  baseAndDrawerHtml.includes('src="/assets/bosses/sugar_bandit.jpg"') &&
  baseAndDrawerHtml.includes('src="/assets/bosses/sugar_bandit_cleansed.jpg"'),
  'Untrusted boss image URLs fall back to static local boss asset paths'
);

// 6. Verify valid image URLs and normal IDs/text continue to render without double-escaping
assert(
  baseAndDrawerHtml.includes('Rex &amp; Canary') && !baseAndDrawerHtml.includes('Rex &amp;amp; Canary'),
  'Already-escaped text like activePet.name is not double-escaped'
);

const customPet = state.customPets.find((p) => p.id === CANARY_PET_ID);
for (const validUrl of [
  'https://example.com/pet.png?a=1&b=2',
  'data:image/png;base64,iVBORw0KGgo=',
  '/assets/pets/rex.webp'
]) {
  customPet.avatar = validUrl;
  const html = renderHeroHQView();
  assert(
    html.includes(`src="${escapeHtml(validUrl)}"`),
    `Valid pet avatar URL renders cleanly: ${validUrl}`
  );
}

// Normal IDs remain intact for store lookups
assert(
  baseAndDrawerHtml.includes('data-rematch-boss-id="sugar_bandit"'),
  'Normal boss IDs remain intact in data-rematch-boss-id'
);
assert(
  weaponModalHtml.includes('data-weapon-id="laser_toothbrush"'),
  'Normal weapon IDs remain intact in data-weapon-id'
);
assert(
  baseAndDrawerHtml.includes('data-item-id="starship_sleep_pod"'),
  'Normal furniture IDs remain intact in data-item-id'
);

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed > 0 ? 1 : 0);
