#!/usr/bin/env node
/**
 * scripts/ledger/seed_ledger.mjs
 *
 * Seeds what the ledger needs before a household can run in authoritative mode:
 *   - reward_rules: one per habit and chore (from the household's own settings),
 *     one per boss, game, routine, waypoint, shrine, chest and expedition biome
 *     (from the app's data files, at today's amounts), and a generic rule per
 *     activity type as the fallback.
 *   - catalog: pets, habitat slot, themes, digital gear, pet gear, treats,
 *     furniture, fees, badges, trophies and the household's rewards, at the
 *     prices the app charges today.
 *   - ledger_config/household: the household time zone.
 *
 * Safe to rerun: every doc is written with merge, and an entry a parent turned
 * off (active: false) stays off. Dry run by default.
 *
 * Usage:
 *   node scripts/ledger/seed_ledger.mjs --code YOURCODE            # dry run
 *   node scripts/ledger/seed_ledger.mjs --code YOURCODE --apply
 */

import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { canonicalTaskId, catalogDocId, rewardRuleDocId, rewardRuleItemDocId } from '../../shared/ledger/ids.js';
import { HABIT_ISLANDS, ROUTINES } from '../../src/constants/routines.js';
import { HYGIENE_BOSSES, DENTAL_BADGES } from '../../src/data/hygieneBossesData.js';
import { ADVENTURE_GAMES } from '../../src/data/learningGamesData.js';
import { MOVEMENT_ROUTINES } from '../../src/data/movementRoutinesData.js';
import { PATH_OF_VALOR_WAYPOINTS, SECRET_SHRINES } from '../../src/data/worldMapData.js';
import { EXPEDITION_BIOMES, EXPEDITION_ARTIFACTS } from '../../src/data/petExpeditionsData.js';
import { PETS_DATABASE, SANCTUARY_TREATS } from '../../src/data/petsData.js';
import { PROFILE_THEMES } from '../../src/data/profileThemesData.js';
import { FURNITURE_ITEMS } from '../../src/data/heroHQData.js';
import { PET_GEAR_CATALOG } from '../../src/data/petGearStudioData.js';
import { DIGITAL_REWARDS_CATALOG } from '../../src/data/digitalRewardsCatalog.js';
import { THREE_D_ASSETS } from '../../src/data/threeDAssetCatalog.js';

import { householdWithLists } from './householdLists.mjs';
const requireFromLedger = createRequire(new URL('../../functions-ledger/package.json', import.meta.url));

// Kept in step with src/state/store.js (not imported: it pulls in browser-only modules).
const PET_PRICE_COINS = 150;
const HABITAT_SLOT_COINS = 250;
const FEES = { expedition_snack: 5, picnic: 15, feed_single_pet: 5 };

function n(v, fallback = 0) {
  const x = Math.floor(Number(v));
  return Number.isFinite(x) && x >= 0 ? x : fallback;
}

function state(data) {
  return data?.stateSnapshot && typeof data.stateSnapshot === 'object' ? { ...data, ...data.stateSnapshot } : (data || {});
}

function rule(activityType, activityId, amounts, opts = {}) {
  const tokens = n(amounts.tokens);
  const points = n(amounts.points);
  return {
    ruleId: activityId ? (activityType === 'habit' || activityType === 'task'
      ? rewardRuleDocId(activityType, activityId)
      : rewardRuleItemDocId(activityType, activityId)) : rewardRuleDocId(activityType),
    activityType,
    ...(activityId ? { activityId: String(activityId) } : {}),
    tokens,
    xp: n(amounts.xp),
    sparks: n(amounts.sparks),
    petXp: n(amounts.petXp),
    points,
    dailyCap: n(opts.dailyCap ?? 20),
    maxBuffPercent: n(opts.maxBuffPercent ?? 50),
    approvalGated: points > 0 || opts.approvalGated === true,
    active: true,
    source: 'seed_v1'
  };
}

// Daily caps per activity type. The server counts the cap across every item of a type,
// so habits and chores have none (0): each one is once per kid per day through
// daily_claims, and a cap of 1 would stop every chore after the first.
const DAILY_CAPS = {
  habit: 0, task: 0, toothbrush_battle: 2, ai_quest: 10, adventure_game: 10, movement_routine: 5,
  world_chest: 10, waypoint_chore: 10, pajamas_tidy: 1, bedtime_story: 1, expedition: 10,
  pet_bath: 5, arcade: 10, world_secret: 20, custom_landmark: 20, toy_box: 30, pet_care: 30, pet_training: 20
};

/** Pure: the waypoint amounts after the parent's task settings (store.getWaypointRewards). */
export function waypointRewards(waypoint, tasks) {
  const defaults = ROUTINES.find((r) => r.id === waypoint.choreKey || canonicalTaskId(r.id) === canonicalTaskId(waypoint.choreKey || ''));
  const cfg = tasks.find((t) => canonicalTaskId(t.id) === canonicalTaskId(waypoint.choreKey || '')) || null;
  const custom = (k) => cfg && cfg[k] !== undefined && (!defaults || cfg[k] !== defaults[k]);
  const bedtime = waypoint.id === 'wp_bedtime';
  const coins = custom('coins') ? n(cfg.coins) : (bedtime ? 30 : n(waypoint.rewardCoins));
  return {
    tokens: coins,
    points: custom('points') ? n(cfg.points) : (custom('coins') ? Math.round(coins / 2) : (bedtime ? 15 : Math.round(n(waypoint.rewardCoins) / 2))),
    xp: custom('xp') ? n(cfg.xp) : (bedtime ? 20 : n(waypoint.rewardXp)),
    sparks: custom('sparks') ? n(cfg.sparks) : (bedtime ? 15 : n(waypoint.rewardSparks))
  };
}

/** Pure: every reward_rules doc for this household. */
export function buildRewardRules(householdData) {
  const s = state(householdData);
  const habits = Array.isArray(s.habitIslands) && s.habitIslands.length ? s.habitIslands : HABIT_ISLANDS;
  const tasks = Array.isArray(s.taskForest) && s.taskForest.length ? s.taskForest : ROUTINES;
  const cap = (t) => ({ dailyCap: t in DAILY_CAPS ? DAILY_CAPS[t] : 20 });
  const rules = new Map();
  const put = (r) => { if (!rules.has(r.ruleId)) rules.set(r.ruleId, r); };

  // Habits and chores: the parent's own amounts, the same defaults as toggleHabitIsland.
  for (const h of habits) {
    if (!h?.id) continue;
    put(rule('habit', h.id, { tokens: h.coins ?? 10, xp: h.xp ?? 15, sparks: h.sparks ?? 15, points: h.points ?? 0 }, cap('habit')));
  }
  for (const t of tasks) {
    if (!t?.id) continue;
    // Every chore goes to a parent in the app, even one worth 0 points, so it is
    // approval-gated: one waiting at a time, and it can be done again once approved.
    put(rule('task', t.id, { tokens: t.coins ?? 10, xp: t.xp ?? 15, sparks: t.sparks ?? 15, points: t.points ?? 0 }, { ...cap('task'), approvalGated: true }));
  }

  // A toothbrush battle pays the boss's Tokens at once and sends its points to a parent,
  // the same points the app used (the brush habit's points, else the parent setting, else 15).
  const brushHabit = habits.find((h) => h?.id === 'toothbrush_adventure_battle');
  const brushPoints = brushHabit?.points !== undefined
    ? n(brushHabit.points)
    : (s.parentSettings?.toothbrushBattlePoints !== undefined ? n(s.parentSettings.toothbrushBattlePoints) : 15);
  const brushOpts = { ...cap('toothbrush_battle'), approvalGated: true };
  for (const b of HYGIENE_BOSSES) {
    put(rule('toothbrush_battle', b.id, { tokens: b.rewardCoins ?? 50, xp: b.rewardXP ?? 75, sparks: b.rewardSparks ?? 15, points: brushPoints }, brushOpts));
  }
  for (const g of ADVENTURE_GAMES) {
    // Base plus the 1-star bonus; more stars are a buff up to maxBuffPercent.
    put(rule('adventure_game', g.id, { tokens: n(g.rewardCoins ?? 25) + 5, xp: n(g.rewardXP ?? 30) + 10, sparks: 10, points: Math.round((n(g.rewardCoins ?? 25) + 5) / 2) }, cap('adventure_game')));
  }
  for (const m of MOVEMENT_ROUTINES) {
    put(rule('movement_routine', m.id, { tokens: m.rewardCoins ?? 40, xp: m.rewardXP ?? 60, sparks: m.rewardSparks ?? 10, points: 10 }, cap('movement_routine')));
  }
  for (const w of PATH_OF_VALOR_WAYPOINTS) {
    put(rule('waypoint_chore', w.id, waypointRewards(w, tasks), cap('waypoint_chore')));
  }
  for (const sh of SECRET_SHRINES) {
    put(rule('world_secret', sh.id, { tokens: sh.rewardCoins, sparks: sh.rewardSparks ?? 15, points: Math.round(n(sh.rewardCoins) / 2) }, cap('world_secret')));
  }
  const map = s.worldAdventureMap && typeof s.worldAdventureMap === 'object' ? s.worldAdventureMap : {};
  for (const c of Array.isArray(map.parentHiddenChests) ? map.parentHiddenChests : []) {
    if (!c?.id) continue;
    put(rule('world_chest', c.id, { tokens: c.rewardCoins, sparks: c.rewardSparks ?? 50, points: Math.round(n(c.rewardCoins) / 2) }, cap('world_chest')));
  }
  for (const l of Array.isArray(map.customLandmarks) ? map.customLandmarks : []) {
    if (!l?.id) continue;
    const coins = n(l.rewardCoins, 25) || 25;
    put(rule('custom_landmark', l.id, { tokens: coins, sparks: n(l.rewardSparks, 10) || 10, points: Math.round(coins / 2) }, cap('custom_landmark')));
  }
  for (const e of EXPEDITION_BIOMES) {
    // Shortest trip; longer trips are a buff up to maxBuffPercent.
    put(rule('expedition', `expedition_${e.id}`, { tokens: e.baseCoins, xp: e.baseXP, sparks: e.baseSparks }, { ...cap('expedition'), maxBuffPercent: 150 }));
  }
  put(rule('pajamas_tidy', null, { tokens: 15, xp: 10, sparks: 10, points: 8 }, cap('pajamas_tidy')));
  const bed = PATH_OF_VALOR_WAYPOINTS.find((w) => w.id === 'wp_bedtime');
  put(rule('bedtime_story', null, bed ? waypointRewards(bed, tasks) : { tokens: 30, xp: 20, sparks: 15, points: 15 }, cap('bedtime_story')));

  // Generic fallbacks for activity types whose items aren't listed above.
  put(rule('toothbrush_battle', null, { tokens: 50, xp: 75, sparks: 15, points: brushPoints }, brushOpts));
  put(rule('ai_quest', null, { tokens: 25, xp: 35, points: 10 }, cap('ai_quest')));
  put(rule('adventure_game', null, { tokens: 30, xp: 40, sparks: 10, points: 15 }, cap('adventure_game')));
  put(rule('movement_routine', null, { tokens: 40, xp: 60, sparks: 10, points: 10 }, cap('movement_routine')));
  put(rule('expedition', null, { tokens: 35, xp: 35, sparks: 20 }, { ...cap('expedition'), maxBuffPercent: 150 }));
  put(rule('world_chest', null, { tokens: 50, sparks: 50, points: 25 }, cap('world_chest')));
  put(rule('waypoint_chore', null, { tokens: 15, xp: 10, sparks: 5, points: 8 }, cap('waypoint_chore')));
  put(rule('world_secret', null, { tokens: 35, sparks: 15, points: 18 }, cap('world_secret')));
  put(rule('pet_bath', null, { tokens: 25, xp: 35, sparks: 10 }, cap('pet_bath')));
  put(rule('arcade', null, { tokens: 5, sparks: 5 }, { ...cap('arcade'), maxBuffPercent: 200 }));
  put(rule('custom_landmark', null, { tokens: 25, sparks: 10, points: 13 }, cap('custom_landmark')));
  put(rule('toy_box', null, { tokens: 2 }, cap('toy_box')));
  put(rule('pet_care', null, { sparks: 10 }, cap('pet_care')));
  put(rule('pet_training', null, { petXp: 25 }, cap('pet_training')));
  return [...rules.values()];
}

function cat(kind, itemId, title, costs = {}, extra = {}) {
  return {
    docId: catalogDocId(kind, String(itemId)),
    itemId: String(itemId),
    kind,
    title: String(title || itemId).slice(0, 120),
    costCoins: n(costs.coins),
    costSparks: n(costs.sparks),
    costPoints: n(costs.points),
    ...extra,
    active: true,
    source: 'seed_v1'
  };
}

/** Pure: every catalog doc for this household. */
export function buildCatalog(householdData) {
  const s = state(householdData);
  const out = new Map();
  const put = (c) => { if (!out.has(c.docId)) out.set(c.docId, c); };

  // The built-in pets plus the household's own (custom and AI pets live in its pets list).
  const householdPets = Array.isArray(s.pets) ? s.pets : [];
  for (const p of [...PETS_DATABASE, ...householdPets]) {
    if (p?.id === undefined || p?.id === null || p.id === '') continue;
    put(cat('pet', p.id, p.name, { coins: PET_PRICE_COINS }, { grantReasons: ['starter_pet', 'adopt', 'egg_hatch'] }));
  }
  put(cat('habitat_slot', 'habitat_slot', 'Habitat Slot', { coins: HABITAT_SLOT_COINS }));
  // The household's saved list first (its own prices), then everything the app adds
  // on start (store.init merges the built-in catalog into every device's list), so an
  // item a kid can see in the shop always has a catalog entry.
  const listOr = (v) => (Array.isArray(v) ? v : []);
  for (const t of [...listOr(s.profileThemes), ...PROFILE_THEMES]) {
    if (t?.id) put(cat('theme', t.id, t.name || t.title, { coins: t.costCoins }));
  }

  for (const g of [...listOr(s.digitalGear), ...DIGITAL_REWARDS_CATALOG, ...THREE_D_ASSETS]) {
    if (!g?.id) continue;
    const sparks = n(g.costSparks);
    const coins = n(g.costCoins ?? g.price ?? g.defaultPrice ?? (sparks > 0 ? 0 : 50));
    put(cat(g.isCustomStudio ? 'studio_item' : 'digital_gear', g.id, g.title || g.name, { coins, sparks }));
  }
  for (const list of Object.values(PET_GEAR_CATALOG)) {
    for (const g of Array.isArray(list) ? list : []) {
      if (!g?.id) continue;
      // Gear the Shop also sells costs the Shop's price (store.getGearPrice).
      const shop = [...listOr(s.digitalGear), ...DIGITAL_REWARDS_CATALOG].find((d) => d?.id === g.id && d.category === 'Pet Gear');
      const price = shop?.costCoins ?? g.costCoins;
      const coins = typeof price === 'number' ? price : Math.max(50, n(g.level, 1) * 50);
      put(cat('pet_gear', g.id, g.name, { coins }));
    }
  }
  for (const a of EXPEDITION_ARTIFACTS) put(cat('pet_gear', a.id, a.name));

  const customFood = Array.isArray(s.parentCustomFood) ? s.parentCustomFood : [];
  for (const t of [...SANCTUARY_TREATS, ...customFood]) {
    if (!t?.id) continue;
    put(cat('treat', t.id, t.name, { coins: t.costCoins }, { servingsPerPurchase: n(t.quantityPerPurchase, 1) || 1 }));
  }

  const customFurniture = Array.isArray(s.parentCustomFurniture) ? s.parentCustomFurniture : [];
  for (const f of [...FURNITURE_ITEMS, ...customFurniture]) {
    if (!f?.id) continue;
    put(cat('hq_furniture', f.id, f.name || f.title, { coins: f.costCoins }, f.milestoneRequirement
      ? { milestoneRequirement: String(f.milestoneRequirement), grantReasons: ['hq_milestone'] }
      : {}));
  }

  for (const [id, coins] of Object.entries(FEES)) put(cat('fee', id, id.replace(/_/g, ' '), { coins }));
  for (const b of DENTAL_BADGES) if (b?.id) put(cat('badge', b.id, b.name || b.title));
  for (const b of HYGIENE_BOSSES) if (b?.trophyRelicId) put(cat('trophy', b.trophyRelicId, `${b.name || b.id} Trophy`));

  const rewards = [...(Array.isArray(s.realLifeRewards) ? s.realLifeRewards : []), ...(Array.isArray(s.rewards) ? s.rewards : [])];
  for (const r of rewards) {
    if (!r?.id) continue;
    const heroIds = Array.isArray(r.heroIds)
      ? [...new Set(r.heroIds.filter((id) => typeof id === 'string').map((id) => id.trim()).filter(Boolean))].slice(0, 20)
      : [];
    put(cat('reward', r.id, r.title || r.name, { points: r.costPoints ?? r.cost ?? r.points }, heroIds.length > 0 ? { heroIds } : {}));
  }
  return [...out.values()];
}

/** Pure: the full plan for one household. */
export function buildLedgerSeed(householdData) {
  const s = state(householdData);
  const timeZone = String(s.parentSettings?.timeZone || householdData?.timeZone || 'America/New_York');
  return { rewardRules: buildRewardRules(householdData), catalog: buildCatalog(householdData), timeZone };
}

export async function seedHousehold(db, rawCode, { apply = false, nowMs = Date.now() } = {}) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,32}$/.test(code)) throw new Error(`Invalid household code: ${rawCode}`);
  const hRef = db.collection('households').doc(code);
  const hSnap = await hRef.get();
  if (!hSnap.exists) throw new Error(`Household ${code} not found`);

  const { data: household, counts: listCounts } = await householdWithLists(hRef, hSnap.data());
  const plan = buildLedgerSeed(household);
  const report = {
    code, apply, rewardRules: plan.rewardRules.length, catalog: plan.catalog.length, timeZone: plan.timeZone, keptOff: 0,
    choresFromSubcollection: listCounts.tasks, habitsFromSubcollection: listCounts.habits
  };
  if (!apply) return report;

  const nowIso = new Date(nowMs).toISOString();
  const writes = [
    ...plan.rewardRules.map((r) => ({ ref: hRef.collection('reward_rules').doc(r.ruleId), data: r })),
    ...plan.catalog.map(({ docId, ...c }) => ({ ref: hRef.collection('catalog').doc(docId), data: c }))
  ];
  // Keep anything a parent turned off.
  const existing = new Map();
  for (let i = 0; i < writes.length; i += 300) {
    const snaps = await db.getAll(...writes.slice(i, i + 300).map((w) => w.ref));
    for (const snap of snaps) if (snap.exists) existing.set(snap.ref.path, snap.data());
  }
  for (let i = 0; i < writes.length; i += 400) {
    const batch = db.batch();
    for (const w of writes.slice(i, i + 400)) {
      const prev = existing.get(w.ref.path);
      const data = { ...w.data, updatedAt: nowIso };
      if (prev?.active === false) { data.active = false; report.keptOff += 1; }
      batch.set(w.ref, data, { merge: true });
    }
    await batch.commit();
  }
  await hRef.collection('ledger_config').doc('household').set({ timeZone: plan.timeZone }, { merge: true });
  return { ...report, applied: true };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = process.argv.slice(2);
  const codeIdx = args.indexOf('--code');
  const code = codeIdx >= 0 ? args[codeIdx + 1] : process.env.HOUSEHOLD_CODE;
  if (!code) {
    console.error('Usage: node scripts/ledger/seed_ledger.mjs --code <HOUSEHOLD_CODE> [--apply]');
    process.exit(1);
  }
  const { initializeApp, getApps } = requireFromLedger('firebase-admin/app');
  const { getFirestore } = requireFromLedger('firebase-admin/firestore');
  const app = getApps().length > 0 ? getApps()[0] : initializeApp();
  console.log(JSON.stringify(await seedHousehold(getFirestore(app), code, { apply: args.includes('--apply') }), null, 2));
}
