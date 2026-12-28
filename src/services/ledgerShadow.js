/**
 * src/services/ledgerShadow.js
 *
 * Ledger mode keeps every action doing what it does in legacy mode. The bridge
 * (ledgerStoreBridge.js) runs the app's own code for an action inside a "shadow":
 *
 *   1. Each kid's balances, levels and owned items are set from the server's
 *      wallets and inventory, so the app's checks ("enough Tokens?", "already
 *      own this pet?") see the real numbers.
 *   2. The app's code runs as usual: logs, streaks, victory screens, equipping,
 *      new chores, HQ layout and so on.
 *   3. What it did to the balances is measured (that is what legacy mode would
 *      have paid, bonuses included) and then put back, because only the server
 *      moves balances. The bridge sends the action to the server, with the
 *      measured amounts so it can pay bonuses within each rule's cap.
 *   4. What it changed on each kid's profile is returned as a patch for
 *      heroes/{id}; household-level changes (logs, chores, habits) save as usual.
 *
 * Nested store calls made by the app's code (addXP, addPetSparks, ...) run their
 * own legacy code while a shadow is open, so one action makes one server call.
 */

import { walletService } from './walletService.js';
import { legacyHeroFromLedger, ledgerTotalsFromLegacyHero } from '../../shared/ledgerProjection.js';
import { HERO_LEVEL_UP_BONUS_TOKENS } from '../../shared/ledger/curves.js';
import { GAME_COINS_KEY } from '../../shared/ledger/playRewards.js';
import { DEFAULT_HQ_THEME_ID } from '../data/heroHQDefaults.js';
import {
  LEDGER_HERO_KEYS as SHARED_LEDGER_HERO_KEYS,
  sanitizeProfileFieldStamps
} from '../utils/heroProfileMerge.js';

// Same list as ledgerHeroFields() in firestore.rules: the server owns these.
// Non-currency profile stamps live in client-writable `profileFieldStamps` and are NOT stripped.
export const LEDGER_HERO_KEYS = SHARED_LEDGER_HERO_KEYS;
const LEDGER_KEY_SET = new Set(LEDGER_HERO_KEYS);
// Never written to a hero profile: its id is fixed, and these are local-only.
// The spelling words (SPELLING_FIELDS in shared/spelling.js) have writers of their own, so an
// ordinary sync never sends an old copy.
const PROFILE_SKIP_KEYS = new Set(['id', 'hq', 'heroHQ', 'spelling', 'spellingKnown', 'spellingTests']);
// Counters more than one device changes at once (a parent's bonus minutes, a kid's
// play time). They are sent as increments (store.js, addScreenTimeMinutesOnServer),
// so the profile sync only writes them when the profile doesn't have them yet.
export const PROFILE_INCREMENT_KEYS = Object.freeze(['screenTimeMinutes']);
const PROFILE_INCREMENT_KEY_SET = new Set(PROFILE_INCREMENT_KEYS);

// Household keys an action can change that are put back if the server says no.
const REVERTIBLE_STATE_KEYS = Object.freeze([
  'taskCompletionLogs', 'habitIslands', 'taskForest', 'activeExpeditions',
  'expeditionHistory', 'heroHQ', 'pendingApprovals', 'inventory', 'equippedPetGear'
]);
// The ones that sync as their own subcollection (shared/domainSync.js).
const REVERTIBLE_DOMAIN_BY_KEY = Object.freeze({
  taskCompletionLogs: 'task_logs',
  habitIslands: 'habits',
  taskForest: 'tasks'
});

function clone(v) {
  if (v === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(v));
  } catch {
    return v;
  }
}

function same(a, b) {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return a === b;
  }
}

/** Every distinct kid object the store holds (the list, and selectedHero when it is a copy). */
function heroObjects(store) {
  const out = [];
  const seen = new Set();
  const add = (h) => {
    if (h && typeof h === 'object' && h.id && !seen.has(h)) {
      seen.add(h);
      out.push(h);
    }
  };
  add(store.state?.selectedHero);
  for (const h of store.state?.heroes || []) add(h);
  return out;
}

function ownedFurnitureIds(heroId, store) {
  const wrapped = new Set((store?.getGiftCratesForHero?.(heroId) || []).map((c) => String(c.item?.id)));
  return walletService.getInventoryForHero(heroId)
    .filter((it) => it && it.kind === 'hq_furniture' && (Number(it.qty ?? it.quantity) || 0) > 0)
    .map((it) => String(it.itemId))
    .filter((id) => !wrapped.has(id));
}

/** Set a kid object's balances and owned items from the server (in place). */
export function projectHeroFromServer(hero, store = null) {
  if (!hero?.id) return hero;
  const wallet = walletService.getWallet(hero.id);
  if (!wallet) return hero;
  const projected = legacyHeroFromLedger(
    hero.id,
    wallet,
    {},
    walletService.getInventoryForHero(hero.id),
    hero
  );
  for (const key of LEDGER_HERO_KEYS) {
    if (key === 'inventory' || key === 'fieldStamps') continue;
    if (projected[key] !== undefined) hero[key] = projected[key];
  }
  // Items the server says the kid owns (bought on another device, say) show as owned;
  // the app's own list keeps its titles and starter items. A gift stays out until it is unwrapped.
  const wrapped = new Set((store?.getGiftCratesForHero?.(hero.id) || []).map((c) => String(c.item?.id)));
  const owned = walletService.getInventoryForHero(hero.id)
    .filter((it) => it && (Number(it.qty ?? it.quantity) || 0) > 0 && it.kind !== 'pet' && it.kind !== 'treat' && it.kind !== 'habitat_slot')
    .map((it) => String(it.itemId))
    .filter((id) => !wrapped.has(id));
  if (owned.length) {
    const list = Array.isArray(hero.inventory) ? hero.inventory : [];
    const missing = owned.filter((id) => !list.includes(id));
    if (missing.length || !Array.isArray(hero.inventory)) hero.inventory = [...list, ...missing];
  }
  hero.tokens = hero.coins;
  // Game coins earned on another tablet count toward today's 50 here too.
  const pot = wallet.activityCounts?.[GAME_COINS_KEY];
  const lastDay = hero.arcadeCoinsLastDate || '';
  if (pot?.day > lastDay || (pot?.day === lastDay && pot.tokens > (hero.arcadeCoinsEarnedToday || 0))) {
    hero.arcadeCoinsLastDate = pot.day;
    hero.arcadeCoinsEarnedToday = pot.tokens || 0;
  }
  return hero;
}

// Legacy keeps one HQ for the household ({ themeId, isNightMode, equippedFurniture,
// unlockedFurnitureIds, featuredTrophyIds }); the ledger keeps one per kid on their
// profile ({ activeTheme, isNightMode, placedFurniture, featuredTrophyIds }) and
// furniture ownership in the inventory.
let _hqOwnerId = null;

/** Which kid state.heroHQ currently stands for (set when a shadow loads it). */
export function hqOwnerId() {
  return _hqOwnerId;
}

/** The profile's HQ in the legacy shape the app's code works with. */
export function legacyHqFromProfile(profileHq, stateHq, ownedIds, isFreeItem = () => false) {
  const base = stateHq && typeof stateHq === 'object' ? clone(stateHq) : {};
  const hq = profileHq && typeof profileHq === 'object' ? profileHq : {};
  const out = { ...base };
  if (hq.activeTheme) out.themeId = hq.activeTheme;
  if (hq.isNightMode !== undefined) out.isNightMode = Boolean(hq.isNightMode);
  if (hq.placedFurniture && typeof hq.placedFurniture === 'object') out.equippedFurniture = clone(hq.placedFurniture);
  if (Array.isArray(hq.featuredTrophyIds)) out.featuredTrophyIds = [...hq.featuredTrophyIds];
  // Free starter pieces stay; anything else only if this kid owns it.
  const free = (Array.isArray(base.unlockedFurnitureIds) ? base.unlockedFurnitureIds : []).filter((id) => isFreeItem(id));
  out.unlockedFurnitureIds = Array.from(new Set([...free, ...ownedIds.map(String)]));
  if (!out.equippedFurniture || typeof out.equippedFurniture !== 'object') out.equippedFurniture = {};
  return out;
}

/** The part of a legacy HQ a kid's profile keeps. */
export function profileHqFromLegacy(stateHq) {
  const h = stateHq && typeof stateHq === 'object' ? stateHq : {};
  const out = {
    activeTheme: h.themeId || h.activeTheme || DEFAULT_HQ_THEME_ID,
    isNightMode: Boolean(h.isNightMode),
    placedFurniture: clone(h.equippedFurniture || h.placedFurniture || {})
  };
  if (Array.isArray(h.featuredTrophyIds)) out.featuredTrophyIds = [...h.featuredTrophyIds];
  return out;
}

function ledgerSnapshot(hero) {
  const out = {};
  for (const key of LEDGER_HERO_KEYS) {
    if (hero[key] !== undefined) out[key] = clone(hero[key]);
  }
  return out;
}

// The kid's owned-item list stays as the app left it (a purchase shows as owned right
// away); it is put back only if the server refuses. Balances always come back.
const KEPT_AFTER_RUN = new Set(['inventory']);

function restoreLedgerFields(hero, snap) {
  for (const key of LEDGER_HERO_KEYS) {
    if (KEPT_AFTER_RUN.has(key)) continue;
    if (snap[key] === undefined) delete hero[key];
    else hero[key] = clone(snap[key]);
  }
}

function profileSnapshot(hero) {
  const out = {};
  for (const [key, value] of Object.entries(hero)) {
    if (LEDGER_KEY_SET.has(key) || PROFILE_SKIP_KEYS.has(key)) continue;
    out[key] = clone(value);
  }
  return out;
}

function profileChanges(before, hero) {
  const patch = {};
  const keys = new Set([...Object.keys(before), ...Object.keys(hero)]);
  for (const key of keys) {
    if (LEDGER_KEY_SET.has(key) || PROFILE_SKIP_KEYS.has(key)) continue;
    if (key === 'profileFieldStamps') {
      const nextStamps = sanitizeProfileFieldStamps(hero.profileFieldStamps);
      const prevStamps = sanitizeProfileFieldStamps(before.profileFieldStamps);
      if (!same(prevStamps, nextStamps) && Object.keys(nextStamps).length > 0) {
        patch.profileFieldStamps = nextStamps;
      }
      continue;
    }
    if (!same(before[key], hero[key])) {
      // A field the app removed is written as null (updateDoc needs a value).
      patch[key] = hero[key] === undefined ? null : clone(hero[key]);
    }
  }
  return patch;
}

function totalsDelta(before, after) {
  const pets = {};
  const pids = new Set([...Object.keys(before.pets), ...Object.keys(after.pets)]);
  for (const pid of pids) {
    const b = before.pets[pid] || { PET_XP: 0, PET_SPARKS: 0 };
    const a = after.pets[pid] || { PET_XP: 0, PET_SPARKS: 0 };
    const d = { PET_XP: a.PET_XP - b.PET_XP, PET_SPARKS: a.PET_SPARKS - b.PET_SPARKS };
    if (d.PET_XP !== 0 || d.PET_SPARKS !== 0) pets[pid] = d;
  }
  const levelsGained = Math.max(0, after.level - before.level);
  return {
    GOLD_POINTS: after.GOLD_POINTS - before.GOLD_POINTS,
    HABIT_TOKENS: after.HABIT_TOKENS - before.HABIT_TOKENS,
    HERO_XP: after.HERO_XP - before.HERO_XP,
    levelsGained,
    // Tokens the action itself paid, without legacy's level-up bonus (the server
    // adds its own level-up bonus).
    earnedTokens: after.HABIT_TOKENS - before.HABIT_TOKENS - levelsGained * HERO_LEVEL_UP_BONUS_TOKENS,
    pets
  };
}

function hasAnyChange(delta) {
  return delta.GOLD_POINTS !== 0 || delta.HABIT_TOKENS !== 0 || delta.HERO_XP !== 0
    || Object.keys(delta.pets).length > 0;
}

export function isShadowOpen(store) {
  return Boolean(store && store.__ledgerShadowDepth > 0);
}

/**
 * Run `original` (the app's own code for an action) in a shadow and report what
 * it did. Synchronous: the app's code is synchronous, and views read its return
 * value right away.
 *
 * Returns {
 *   result,                       the app's own return value
 *   heroes: { [heroId]: { delta, patch, ledgerBefore, ledgerAfter } },
 *   selectedHeroId,
 *   hqPatch,                      the selected kid's HQ layout, when it changed
 *   newFurnitureIds,              furniture the app unlocked for the selected kid
 *   addedHeroIds, removedHeroIds, kids the app added or removed
 *   stateBefore, stateAfter,      copies of the household keys an action can change
 *   changed,                      false when the app did nothing (refused, already done)
 *   revert()                      put the kid profiles and household keys back
 * }
 */
export function runInShadow(store, original, args) {
  const state = store.state || {};
  const heroes = heroObjects(store);
  const selectedHeroId = state.selectedHero?.id || state.heroes?.[0]?.id || null;

  for (const hero of heroes) projectHeroFromServer(hero, store);

  // Legacy keeps one HQ for the household; the ledger keeps one per kid.
  const profile = selectedHeroId ? walletService.getHeroProfile(selectedHeroId) : null;
  const ownedBefore = selectedHeroId ? ownedFurnitureIds(selectedHeroId, store) : [];
  if (selectedHeroId) {
    const isFree = (id) => typeof store.isHQFurnitureOwnedByHero === 'function'
      && store.isHQFurnitureOwnedByHero(selectedHeroId, id);
    state.heroHQ = legacyHqFromProfile(profile?.hq, state.heroHQ, ownedBefore, isFree);
    if (state.selectedHero && state.selectedHero.id === selectedHeroId) {
      state.selectedHero.heroHQ = {
        themeId: state.heroHQ.themeId || 'dino_treehouse',
        isNightMode: Boolean(state.heroHQ.isNightMode),
        equippedFurniture: clone(state.heroHQ.equippedFurniture || {}),
        unlockedFurnitureIds: [...(state.heroHQ.unlockedFurnitureIds || [])],
        featuredTrophyIds: Array.isArray(state.heroHQ.featuredTrophyIds)
          ? [...state.heroHQ.featuredTrophyIds]
          : (Array.isArray(state.selectedHero.featuredTrophyIds) ? [...state.selectedHero.featuredTrophyIds] : ['rookie_hero_crest'])
      };
    }
    _hqOwnerId = selectedHeroId;
  }

  const hqBefore = profileHqFromLegacy(state.heroHQ);
  const unlockedBefore = new Set((state.heroHQ?.unlockedFurnitureIds || []).map(String));

  const before = heroes.map((hero) => ({
    hero,
    ledger: ledgerSnapshot(hero),
    profile: profileSnapshot(hero),
    totals: ledgerTotalsFromLegacyHero(hero)
  }));
  const stateBefore = {};
  for (const key of REVERTIBLE_STATE_KEYS) stateBefore[key] = clone(state[key]);
  const heroIdsBefore = new Set((state.heroes || []).map((h) => h?.id).filter(Boolean));
  const logsBefore = Array.isArray(state.taskCompletionLogs) ? state.taskCompletionLogs.length : 0;
  const firstLogBefore = state.taskCompletionLogs?.[0]?.id || null;

  store.__ledgerShadowDepth = (store.__ledgerShadowDepth || 0) + 1;
  let result;
  try {
    result = original.apply(store, args);
  } finally {
    store.__ledgerShadowDepth -= 1;
  }

  // Per kid: what the balances moved by, and what else changed.
  const byId = {};
  for (const entry of before) {
    const { hero } = entry;
    const delta = totalsDelta(entry.totals, ledgerTotalsFromLegacyHero(hero));
    const patch = profileChanges(entry.profile, hero);
    const ledgerAfter = ledgerSnapshot(hero);
    const prev = byId[hero.id];
    // selectedHero comes first and is the copy the app edits; a list copy only
    // adds what it changed on its own.
    if (!prev) {
      byId[hero.id] = { delta, patch, ledgerBefore: entry.ledger, ledgerAfter };
    } else {
      if (!hasAnyChange(prev.delta) && hasAnyChange(delta)) {
        prev.delta = delta;
        prev.ledgerBefore = entry.ledger;
        prev.ledgerAfter = ledgerAfter;
      }
      for (const [k, v] of Object.entries(patch)) {
        if (!(k in prev.patch)) prev.patch[k] = v;
      }
    }
    entry.keptAfter = Object.fromEntries([...KEPT_AFTER_RUN].map((k) => [k, clone(hero[k])]));
    restoreLedgerFields(hero, entry.ledger);
  }
  // Kid objects the app made while it ran (a new kid, or a fresh copy from
  // syncSelectedHeroWithHeroes) get the server's balances too.
  const known = new Set(before.map((e) => e.hero));
  for (const hero of heroObjects(store)) {
    if (!known.has(hero)) projectHeroFromServer(hero, store);
  }
  const heroIdsAfter = new Set((state.heroes || []).map((h) => h?.id).filter(Boolean));
  const addedHeroIds = [...heroIdsAfter].filter((id) => !heroIdsBefore.has(id));
  const removedHeroIds = [...heroIdsBefore].filter((id) => !heroIdsAfter.has(id));

  const stateAfter = {};
  for (const key of REVERTIBLE_STATE_KEYS) stateAfter[key] = clone(state[key]);

  let hqPatch = null;
  let newFurnitureIds = [];
  if (selectedHeroId && state.heroHQ && typeof state.heroHQ === 'object') {
    newFurnitureIds = (state.heroHQ.unlockedFurnitureIds || []).filter((id) => id && !unlockedBefore.has(String(id)));
    const hqAfter = profileHqFromLegacy(state.heroHQ);
    if (!same(hqAfter, hqBefore)) hqPatch = hqAfter;
  }

  const logsAfter = Array.isArray(state.taskCompletionLogs) ? state.taskCompletionLogs.length : 0;
  const firstLogAfter = state.taskCompletionLogs?.[0]?.id || null;
  const changed = Object.values(byId).some((h) => hasAnyChange(h.delta) || Object.keys(h.patch).length > 0)
    || logsAfter !== logsBefore || firstLogAfter !== firstLogBefore
    || REVERTIBLE_STATE_KEYS.some((k) => !same(stateBefore[k], stateAfter[k]))
    || Boolean(hqPatch) || newFurnitureIds.length > 0
    || addedHeroIds.length > 0 || removedHeroIds.length > 0;

  const revert = () => {
    for (const entry of before) {
      const { hero } = entry;
      for (const key of KEPT_AFTER_RUN) {
        if (!same(hero[key] === undefined ? null : hero[key], entry.keptAfter?.[key] ?? null)) continue;
        if (entry.ledger[key] === undefined) delete hero[key];
        else hero[key] = clone(entry.ledger[key]);
      }
      const patch = byId[hero.id]?.patch || {};
      for (const key of Object.keys(patch)) {
        // Only put back what nobody changed again since.
        const now = hero[key] === undefined ? null : hero[key];
        if (!same(now, patch[key])) continue;
        if (entry.profile[key] === undefined) delete hero[key];
        else hero[key] = clone(entry.profile[key]);
      }
    }
    for (const key of REVERTIBLE_STATE_KEYS) {
      if (same(state[key], stateAfter[key])) {
        state[key] = clone(stateBefore[key]);
        // The action's own push may already have sent these lists: send the undo too.
        const domain = REVERTIBLE_DOMAIN_BY_KEY[key];
        if (domain && typeof store.markDomainDirty === 'function' && !same(stateBefore[key], stateAfter[key])) store.markDomainDirty(domain);
      }
    }
  };

  return {
    result,
    heroes: byId,
    selectedHeroId,
    hqPatch,
    newFurnitureIds,
    addedHeroIds,
    removedHeroIds,
    stateBefore,
    stateAfter,
    changed,
    revert
  };
}

/**
 * Profile changes the app made outside a wrapped action (a pet renamed, the active
 * pet switched, the HQ theme changed, ...), as patches for heroes/{id}: every
 * non-balance field whose value differs from the kid's profile on the server.
 * Kids without a profile (not on the ledger) are skipped.
 */
export function profilePatchesFromState(store) {
  const state = store?.state || {};
  const selected = state.selectedHero;
  const out = {};
  const seen = new Set();
  const consider = (hero) => {
    if (!hero?.id || seen.has(hero.id)) return;
    seen.add(hero.id);
    const profile = walletService.getHeroProfile(hero.id);
    if (!profile) return;
    const patch = {};
    for (const [key, value] of Object.entries(hero)) {
      if (LEDGER_KEY_SET.has(key) || PROFILE_SKIP_KEYS.has(key) || value === undefined) continue;
      if (typeof value === 'function') continue;
      if (PROFILE_INCREMENT_KEY_SET.has(key) && profile[key] !== undefined) continue;
      if (key === 'profileFieldStamps') {
        const cleanLocal = sanitizeProfileFieldStamps(value);
        const cleanRemote = sanitizeProfileFieldStamps(profile.profileFieldStamps);
        if (Object.keys(cleanLocal).length > 0 && !same(cleanLocal, cleanRemote)) {
          patch.profileFieldStamps = cleanLocal;
        }
        continue;
      }
      if (!same(value, profile[key])) patch[key] = clone(value);
    }
    const hqSource = (hero.id === _hqOwnerId && hero.id === selected?.id && state.heroHQ)
      ? state.heroHQ
      : (hero.heroHQ && typeof hero.heroHQ === 'object' ? hero.heroHQ : null);
    if (hqSource) {
      const hq = profileHqFromLegacy(hqSource);
      if (!same(hq, profile.hq ? profileHqFromLegacy(legacyHqFromProfile(profile.hq, {}, [])) : null)) patch.hq = hq;
    }
    if (Object.keys(patch).length > 0) out[hero.id] = patch;
  };
  consider(selected);
  for (const hero of state.heroes || []) consider(hero);
  return out;
}
