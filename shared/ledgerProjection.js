/**
 * shared/ledgerProjection.js
 *
 * Pure conversions between the ledger (wallets, inventory, hero profiles) and the
 * legacy hero shape the app's own code works with. Used by scripts/ledger/rollback.mjs
 * and, in ledger mode, by the app (src/services/ledgerShadow.js) so the app's normal
 * code can run against the server's balances.
 */
import { heroLevelFromCum, heroCumFrom, petLevelFromCum, petCumFrom } from './ledger/curves.js';

function nonNeg(v) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Pure: one hero in the legacy shape, from its wallet, profile and inventory docs.
 * Legacy keeps XP as "into the current level", pets in per-hero maps, and owned
 * pets, themes, habitat slots and treats on the hero itself.
 */
export function legacyHeroFromLedger(heroId, wallet, profile, heroInv, base = {}) {
  const w = wallet || {};
  const p = profile || {};
  const balances = w.balances || {};
  const hero = heroLevelFromCum(nonNeg(balances.HERO_XP));

  const petSparkMap = { ...(base.petSparkMap || {}) };
  const petLevelMap = { ...(base.petLevelMap || {}) };
  const petXpMap = { ...(base.petXpMap || {}) };
  for (const [pid, pet] of Object.entries(w.pets || {})) {
    const cum = nonNeg(pet?.PET_XP);
    const lv = petLevelFromCum(cum);
    petSparkMap[pid] = nonNeg(pet?.PET_SPARKS);
    petLevelMap[pid] = lv.level;
    petXpMap[pid] = lv.xpIntoLevel;
  }

  const unlockedPetIds = new Set();
  const unlockedThemes = new Set(Array.isArray(base.unlockedThemes) ? base.unlockedThemes : []);
  // Legacy keeps treat stock as a plain count per treat id (see buyTreatPack).
  const consumables = base.consumables && typeof base.consumables === 'object' && !Array.isArray(base.consumables)
    ? { ...base.consumables }
    : {};
  let extraSlots = 0;
  let sawSlotDoc = false;
  for (const item of heroInv) {
    const qty = nonNeg(item.qty ?? item.quantity);
    if (item.kind === 'pet' && qty > 0) unlockedPetIds.add(String(item.itemId));
    else if (item.kind === 'theme' && qty > 0) unlockedThemes.add(item.itemId);
    else if (item.kind === 'habitat_slot') { sawSlotDoc = true; extraSlots += qty; }
    else if (item.kind === 'treat') {
      const servings = nonNeg(item.servingsRemaining ?? qty);
      if (servings > 0) consumables[item.itemId] = servings;
      else delete consumables[item.itemId];
    }
  }

  const activePetId = p.activePetId ?? base.activePetId ?? null;
  const activeSparks = activePetId != null ? nonNeg(petSparkMap[String(activePetId)]) : nonNeg(base.sparks);

  const merged = {
    ...base,
    ...p,
    id: heroId,
    name: p.name || base.name || heroId,
    points: nonNeg(balances.GOLD_POINTS),
    coins: nonNeg(balances.HABIT_TOKENS),
    level: hero.level,
    xp: hero.xpIntoLevel,
    xpNext: hero.xpNext,
    sparks: activeSparks,
    evolutionSparks: activeSparks,
    petSparkMap,
    petLevelMap,
    petXpMap,
    unlockedPetIds: unlockedPetIds.size > 0 ? Array.from(unlockedPetIds) : (p.unlockedPetIds || base.unlockedPetIds || []),
    unlockedThemes: Array.from(unlockedThemes),
    consumables,
    habitatSlots: sawSlotDoc ? 1 + extraSlots : (base.habitatSlots ?? p.habitatSlots ?? 1)
  };
  if (activePetId != null) merged.activePetId = activePetId;
  return merged;
}

/**
 * Pure: the ledger-side totals a legacy hero object stands for. Hero XP and Pet XP
 * become cumulative (the ledger's unit); pets are read from the per-hero maps.
 */
export function ledgerTotalsFromLegacyHero(hero) {
  const h = hero || {};
  const level = Math.max(1, nonNeg(h.level) || 1);
  let heroXp = 0;
  try { heroXp = heroCumFrom(level, nonNeg(h.xp)); } catch { heroXp = 0; }
  const pets = {};
  const ids = new Set([
    ...Object.keys(h.petSparkMap || {}),
    ...Object.keys(h.petXpMap || {}),
    ...Object.keys(h.petLevelMap || {})
  ]);
  for (const pid of ids) {
    const lvl = Math.max(1, nonNeg(h.petLevelMap?.[pid]) || 1);
    let xp = 0;
    try { xp = petCumFrom(lvl, nonNeg(h.petXpMap?.[pid])); } catch { xp = 0; }
    pets[pid] = { PET_XP: xp, PET_SPARKS: nonNeg(h.petSparkMap?.[pid]) };
  }
  return {
    GOLD_POINTS: nonNeg(h.points),
    HABIT_TOKENS: nonNeg(h.coins),
    HERO_XP: heroXp,
    level,
    pets
  };
}
