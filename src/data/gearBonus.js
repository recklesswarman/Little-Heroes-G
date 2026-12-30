// Names and labels for gear bonuses. Small and import-free, so the store can use it at startup.

export function formatStatBonusName(type) {
  switch (type) {
    case 'damage_boost': return 'AR Boss Damage';
    case 'coin_boost': return 'Habit Coins';
    case 'xp_boost': return 'Quest XP';
    case 'hero_xp': return 'XP';
    case 'speed_boost': return 'Runway & Habit Speed';
    case 'defense_boost': return 'Pet Defense & Vitality';
    case 'joy_boost': return 'Happiness & Joy';
    case 'energy_boost': return 'Energy Regeneration';
    case 'hygiene_boost': return 'Cleanliness Recovery';
    case 'expedition_speed': return '3D Expedition Speed';
    case 'expedition_fuel': return 'Starlight Fuel Saver';
    case 'shield_deflect': return 'Boss Shield Deflect';
    default: return 'Hero Power';
  }
}

export function gearBonusLabel(gear) {
  return `+${gear.statBonusPercent ?? 15}% ${formatStatBonusName(gear.statBonusType || 'coin_boost')}`;
}

/** True while a saved item still has the bonus it came with. */
export function hasBuiltInBonus(saved, builtIn) {
  return (saved.statBonusType ?? builtIn.statBonusType) === builtIn.statBonusType
    && (saved.statBonusPercent ?? builtIn.statBonusPercent) === builtIn.statBonusPercent;
}

/** What pet clothes can add: the only bonuses the studio offers. */
export const PET_BONUSES = ['coin_boost', 'xp_boost', 'damage_boost'];
export const petBonus = (type) => (PET_BONUSES.includes(type) ? type : 'coin_boost');

const PET_CLOTHES = ['pet gear', 'masks', 'capes', 'armor', 'boots'];
const WORN_OR_COLLECTED = ['avatar gear', 'accessories', 'music', 'badges', 'trophies', 'stickers', 'loot'];

/**
 * True when the item's bonus changes something. Pet clothes add coins, XP and hits. What a hero wears adds only
 * 'hero_xp', and what is only collected adds nothing. Weapons, shields and snacks have bonuses of their own.
 */
export function bonusWorks(gear) {
  const type = gear?.statBonusType;
  if (!type) return false;
  const category = String(gear.category || '').toLowerCase();
  if (PET_CLOTHES.includes(category)) return PET_BONUSES.includes(type);
  if (WORN_OR_COLLECTED.includes(category)) return type === 'hero_xp' || type === 'shield_duration';
  return true;
}

/** What a parent may choose for this item. Only pet clothes have a real choice; the rest keep their own kind. */
export function bonusChoices(gear) {
  const category = String(gear?.category || '').toLowerCase();
  if (PET_CLOTHES.includes(category)) return PET_BONUSES;
  return [...new Set([category === 'weapons' && 'damage_boost', gear?.statBonusType])].filter(Boolean);
}

/** Takes the promise off an item whose bonus does nothing (the older gear). Changes the item itself. */
export function dropEmptyBonus(gear) {
  if (!bonusWorks(gear)) {
    delete gear.statBonusType;
    delete gear.statBonusPercent;
    delete gear.statBonusLabel;
  }
  return gear;
}
