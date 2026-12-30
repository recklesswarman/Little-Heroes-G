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
