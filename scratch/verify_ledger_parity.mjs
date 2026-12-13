/**
 * scratch/verify_ledger_parity.mjs
 *
 * Ledger mode keeps every action doing what it does in legacy mode
 * (src/services/ledgerShadow.js + ledgerStoreBridge.js):
 * 1. the app's own code runs (logs, streaks, victory screens, equipping, new kids),
 * 2. balances stay the server's, and the server gets the action with what the app
 *    would have paid (bonuses included),
 * 3. profile changes are saved to heroes/{id},
 * 4. nothing is sent when the app itself refused or the action was already done,
 * 5. a server refusal puts the action's changes back.
 * Plus the server-side bonus cap and the wallet/inventory shapes the client reads.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { walletService } from '../src/services/walletService.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { store } from '../src/state/store.js';
import { buffPercentFromObserved, applyBuffPercent } from '../shared/ledger/curves.js';
import { legacyHeroFromLedger, ledgerTotalsFromLegacyHero } from '../shared/ledgerProjection.js';
import { legacyHqFromProfile, profileHqFromLegacy } from '../src/services/ledgerShadow.js';
import { ROOM_THEMES, DEFAULT_HQ_THEME_ID, createDefaultHeroHQ } from '../src/data/heroHQData.js';

console.log('🧪 Running ledger parity suite...');

// --- Server bonus cap (shared/ledger/curves.js) ---
assert.equal(buffPercentFromObserved(10, 13, 50), 30, 'a 30% bonus passes through');
assert.equal(buffPercentFromObserved(10, 100, 50), 50, 'capped at the rule\'s maxBuffPercent');
assert.equal(buffPercentFromObserved(10, 8, 50), 0, 'paying less than the rule never lowers it');
assert.equal(buffPercentFromObserved(0, 8, 50), 0, 'a rule paying 0 gets no bonus');
assert.equal(buffPercentFromObserved(10, 'x', 50), 0);
assert.equal(applyBuffPercent(30, buffPercentFromObserved(30, 39, 50), 50), 39, 'base + bonus equals what the app paid');
console.log('  ✅ bonuses become a buff on the rule\'s amount, capped by the rule');

// --- Projection round trip ---
{
  const wallet = { balances: { HABIT_TOKENS: 120, GOLD_POINTS: 40, HERO_XP: 260 }, pets: { 7: { PET_XP: 150, PET_SPARKS: 9 } } };
  const hero = legacyHeroFromLedger('h1', wallet, { activePetId: '7' }, [{ kind: 'pet', itemId: '7', qty: 1 }], {});
  assert.equal(hero.coins, 120);
  assert.equal(hero.points, 40);
  assert.equal(hero.level, 3, '260 cumulative XP is level 3');
  const totals = ledgerTotalsFromLegacyHero(hero);
  assert.equal(totals.HERO_XP, 260, 'XP converts back to the same cumulative total');
  assert.deepEqual(totals.pets['7'], { PET_XP: 150, PET_SPARKS: 9 });
  assert.deepEqual(hero.unlockedPetIds, ['7']);
}
console.log('  ✅ wallet ↔ legacy hero projection round-trips');

// --- HQ shapes & shared default factory ---
{
  const validThemeIds = new Set(ROOM_THEMES.map((t) => t.id));
  assert.ok(validThemeIds.has(DEFAULT_HQ_THEME_ID), 'DEFAULT_HQ_THEME_ID must exist in ROOM_THEMES');

  const first = createDefaultHeroHQ();
  const second = createDefaultHeroHQ();
  assert.notEqual(first, second, 'createDefaultHeroHQ returns a fresh top-level object');
  assert.notEqual(first.equippedFurniture, second.equippedFurniture, 'equippedFurniture is not shared');
  assert.notEqual(first.unlockedFurnitureIds, second.unlockedFurnitureIds, 'unlockedFurnitureIds is not shared');
  assert.notEqual(first.furnitureOwners, second.furnitureOwners, 'furnitureOwners is not shared');
  assert.notEqual(first.featuredTrophyIds, second.featuredTrophyIds, 'featuredTrophyIds is not shared');

  first.equippedFurniture.bed = 'mutated_bed';
  first.unlockedFurnitureIds.push('mutated_item');
  first.furnitureOwners.mutated_item = 'hero_1';
  first.featuredTrophyIds.push('mutated_trophy');
  assert.equal(second.equippedFurniture.bed, 'dino_leaf_canopy', 'mutations to equippedFurniture do not leak');
  assert.equal(second.unlockedFurnitureIds.includes('mutated_item'), false, 'mutations to unlockedFurnitureIds do not leak');
  assert.deepEqual(second.furnitureOwners, {}, 'mutations to furnitureOwners do not leak');
  assert.equal(second.featuredTrophyIds.includes('mutated_trophy'), false, 'mutations to featuredTrophyIds do not leak');
  assert.equal(second.themeId, DEFAULT_HQ_THEME_ID);

  // Missing-state legacy getHeroHQ() returns canonical defaults with a valid themeId.
  walletService.setLedgerMode('legacy');
  const savedHeroHQ = store.state.heroHQ;
  store.state.heroHQ = null;
  const legacyFallback = store.getHeroHQ();
  store.state.heroHQ = savedHeroHQ;
  assert.ok(validThemeIds.has(legacyFallback.themeId), 'legacy getHeroHQ fallback uses a valid ROOM_THEMES id');
  assert.equal(legacyFallback.themeId, DEFAULT_HQ_THEME_ID);
  assert.deepEqual(legacyFallback, createDefaultHeroHQ());

  // profileHqFromLegacy falls back to DEFAULT_HQ_THEME_ID when theme is missing.
  const emptyProfileHq = profileHqFromLegacy({});
  assert.ok(validThemeIds.has(emptyProfileHq.activeTheme), 'profileHqFromLegacy fallback uses a valid ROOM_THEMES id');
  assert.equal(emptyProfileHq.activeTheme, DEFAULT_HQ_THEME_ID);

  const legacy = legacyHqFromProfile(
    { activeTheme: 'space_station', isNightMode: true, placedFurniture: { bed: 'rocket_bed' } },
    { themeId: 'dino_treehouse', unlockedFurnitureIds: ['starter_rug', 'other_kids_bed'], equippedFurniture: {} },
    ['rocket_bed'],
    (id) => id === 'starter_rug'
  );
  assert.equal(legacy.themeId, 'space_station');
  assert.deepEqual(legacy.equippedFurniture, { bed: 'rocket_bed' });
  assert.deepEqual(legacy.unlockedFurnitureIds.sort(), ['rocket_bed', 'starter_rug'], 'another kid\'s paid item is not owned');
  assert.deepEqual(profileHqFromLegacy(legacy), { activeTheme: 'space_station', isNightMode: true, placedFurniture: { bed: 'rocket_bed' } });
}
console.log('  ✅ the HQ maps between the household shape and each kid\'s profile');

// --- Store in ledger mode ---
const calls = [];
let refuse = null;
ledgerClient.setActiveHouseholdCode('TESTFAM');
ledgerClient.setCallableForTest(async (payload) => {
  calls.push(payload);
  if (refuse && refuse(payload)) {
    const err = new Error('no');
    err.code = 'failed-precondition';
    throw err;
  }
  return { ok: true };
});
const profileWrites = [];
ledgerClient.updateHeroProfileFields = async (code, heroId, fields) => {
  profileWrites.push({ heroId, fields });
  return true;
};
const settle = async () => {
  await store.__lastLedgerOp?.catch?.(() => {});
  await new Promise((r) => setTimeout(r, 0));
};

walletService.setLedgerMode('authoritative');
const HERO = store.state.selectedHero?.id || store.state.heroes[0].id;
const injectWallet = (tokens) => walletService._injectSnapshotForTest({
  wallets: {
    [HERO]: {
      version: 1,
      balances: { HABIT_TOKENS: tokens, GOLD_POINTS: 50, HERO_XP: 40 },
      pets: { 1: { PET_XP: 0, PET_SPARKS: 30 } },
      heroLevel: 1
    }
  },
  heroes: [{ id: HERO, name: store.state.selectedHero?.name || 'Hero', activePetId: '1', hq: { activeTheme: 'dino_treehouse', placedFurniture: {} } }],
  approvals: [],
  inventory: [{ heroId: HERO, itemId: '1', kind: 'pet', qty: 1 }],
  fromCache: false
});
injectWallet(1000);

// Wallet shapes the server really writes.
assert.equal(walletService.balanceOf(HERO, 'PET_SPARKS', '1'), 30, 'pet sparks read from wallet.pets');
assert.equal(walletService.heroOwnsItem(HERO, 'pet', '1'), true, 'inventory qty is read');
console.log('  ✅ the client reads pet balances and owned items in the shape the server writes');

// 1. A habit: the app logs it and marks it done; the server gets the earn.
{
  calls.length = 0;
  const habit = store.state.habitIslands.find((h) => h.id === 'drink_water');
  const logsBefore = (store.state.taskCompletionLogs || []).length;
  store.toggleHabitIsland('drink_water');
  await settle();
  assert.equal(store.state.taskCompletionLogs.length, logsBefore + 1, 'completion log written');
  assert.equal(habit.completed, true, 'habit shows done');
  const earn = calls.find((c) => c.action === 'recordActivity' && c.args.activityType === 'habit');
  assert.ok(earn, 'server got the habit');
  assert.equal(calls.filter((c) => c.action === 'recordActivity').length, 1, 'one call, even though the app also ran addXP and addPetSparks');
  assert.ok(earn.args.observedTokens >= habit.coins, 'what the app paid goes with it');
  const hero = store.state.selectedHero;
  assert.equal(hero.coins, 1000, 'the balance is still the server\'s');

  // Tapping again the same day: the app says "already done", nothing is sent.
  calls.length = 0;
  store.toggleHabitIsland('drink_water');
  await settle();
  assert.equal(calls.length, 0, 'already done today: no server call');
}
console.log('  ✅ habits log, tick and pay once through the server');

// 2. The brushing battle keeps its streak, history and victory screen.
{
  calls.length = 0;
  profileWrites.length = 0;
  const logsBefore = store.state.taskCompletionLogs.length;
  store.completeToothbrushBattle('sugar_bandit', 120, 90, {});
  await settle();
  const hero = store.state.selectedHero;
  assert.ok(store.state.taskCompletionLogs.length > logsBefore, 'battle logged');
  assert.ok(hero.brushStreakData, 'brush streak kept');
  assert.ok(Array.isArray(hero.dentalBattleHistory) && hero.dentalBattleHistory.length > 0, 'battle history kept');
  const earn = calls.find((c) => c.action === 'recordActivity' && c.args.activityType === 'toothbrush_battle');
  assert.ok(earn, 'server got the battle');
  assert.ok(earn.args.observedTokens > 0, 'the battle\'s coins (with streak and gear bonuses) go with it');
  const write = profileWrites.find((w) => w.heroId === HERO);
  assert.ok(write && write.fields.dentalBattleHistory, 'battle history saved to the profile');
  assert.equal('coins' in write.fields || 'xp' in write.fields || 'level' in write.fields, false, 'no balance in a profile write');
  assert.equal(hero.coins, 1000);
}
console.log('  ✅ the brushing battle keeps streaks, history and screens, and pays through the server');

// 3. Shop: not enough Tokens means the app refuses and nothing is sent; enough means a purchase.
{
  injectWallet(5);
  calls.length = 0;
  const realAlert = globalThis.alert;
  globalThis.alert = () => {};
  store.buyHabitatSlot();
  globalThis.alert = realAlert;
  await settle();
  assert.equal(calls.length, 0, 'too few Tokens: the app refuses and no purchase is sent');

  injectWallet(1000);
  calls.length = 0;
  const ok = store.buyHabitatSlot();
  await settle();
  assert.equal(ok, true, 'the view gets the app\'s own answer');
  const buy = calls.find((c) => c.action === 'purchase' && c.args.kind === 'habitat_slot');
  assert.ok(buy, 'purchase sent');
  assert.equal(store.state.selectedHero.coins, 1000, 'the server charges, not the app');
}
console.log('  ✅ purchases follow the app\'s own checks and are charged by the server');

// 4. A server refusal puts the action back.
{
  injectWallet(1000);
  calls.length = 0;
  refuse = (p) => p.action === 'recordActivity';
  const logsBefore = store.state.taskCompletionLogs.length;
  store.toggleHabitIsland('gentle_words');
  assert.equal(store.state.taskCompletionLogs.length, logsBefore + 1, 'logged right away');
  await settle();
  await new Promise((r) => setTimeout(r, 5));
  refuse = null;
  assert.equal(store.state.taskCompletionLogs.length, logsBefore, 'log removed after the server said no');
  assert.equal(store.state.taskCompletionLogs.some((l) => l.taskId === 'gentle_words'), false, 'no log left for the refused habit');
  assert.notEqual(store.state.habitIslands.find((h) => h.id === 'gentle_words').completed, true, 'the habit no longer shows done');
}
console.log('  ✅ when the server refuses, the action\'s changes are put back');

// 5. A new kid keeps the app's id; a renamed kid is saved to their profile.
{
  calls.length = 0;
  store.addHero({ name: 'Parity Kid' });
  await settle();
  const open = calls.find((c) => c.action === 'openWallet');
  assert.ok(open, 'wallet opened');
  assert.ok(store.state.heroes.some((h) => h.id === open.args.heroId), 'the server wallet uses the id the app gave the kid');
  assert.equal(open.args.profile.name, 'Parity Kid');
  assert.equal('coins' in open.args.profile, false, 'balances are not part of the profile');

  profileWrites.length = 0;
  store.editHero(HERO, { name: 'Renamed Hero' });
  await settle();
  const w = profileWrites.find((x) => x.heroId === HERO && x.fields.name === 'Renamed Hero');
  assert.ok(w, 'new name saved to the profile');
}
console.log('  ✅ adding and editing kids work through the profile and wallet');

// 6. Other changes on a kid are saved to the profile when the app saves.
{
  profileWrites.length = 0;
  // addHero switched to the new kid, so change the first kid in the list.
  store.state.heroes.find((h) => h.id === HERO).favoriteColor = 'teal';
  store.__syncLedgerProfilesNow();
  await settle();
  assert.ok(profileWrites.some((x) => x.heroId === HERO && x.fields.favoriteColor === 'teal'), 'profile field saved');
  assert.equal(profileWrites.some((x) => 'coins' in x.fields), false, 'never a balance');
}
console.log('  ✅ other kid changes are saved to the kid\'s profile');

// 7. Missing profile.hq in authoritative mode falls back to a valid ROOM_THEMES id and profile shape.
{
  const validThemeIds = new Set(ROOM_THEMES.map((t) => t.id));
  const missingProfileFallback = store.getHeroHQ('hero_without_profile');
  assert.ok(validThemeIds.has(missingProfileFallback.activeTheme), 'authoritative getHeroHQ fallback uses a valid ROOM_THEMES id');
  assert.deepEqual(missingProfileFallback, { activeTheme: DEFAULT_HQ_THEME_ID, placedFurniture: {} });
}
console.log('  ✅ missing profile HQ in ledger mode falls back to a valid theme and profile contract');

walletService.setLedgerMode('legacy');
console.log('✅ Ledger parity suite passed.');
process.exit(0);
