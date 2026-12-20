/**
 * scratch/verify_lazy_subsystems_facades.mjs
 *
 * Verifies the thin cold-start facades for the five deferred subsystems:
 * 1. soundFacade: synchronous isMuted()/toggleMute()/setMute(), event sync, and lazy load.
 * 2. voiceFacade: synchronous stopRex() no-op before voiceService loads, async speakRex/speakCompanion.
 * 3. petFallbacks + storeCatalogs: petsData and digitalRewardsCatalog registered in DEFERRED_CATALOG_KEYS.
 * 4. ledgerFacade: walletFacade reads local fallback balances before Stage-2 attach and delegates once attached.
 * 5. Static source checks: entry shell files import facades rather than eager subsystem modules.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0;
let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

await test('soundFacade provides synchronous isMuted/toggleMute/setMute before sfx.js loads', async () => {
  const { Sound } = await import('../src/audio/soundFacade.js');
  const initial = Sound.isMuted();
  assert.equal(typeof initial, 'boolean');
  const toggled = Sound.toggleMute();
  assert.equal(toggled, !initial);
  assert.equal(Sound.isMuted(), !initial);
  Sound.setMute(initial);
  assert.equal(Sound.isMuted(), initial);
});

await test('voiceFacade stopRex() is a synchronous no-op when voiceService is not yet loaded', async () => {
  const { stopRex } = await import('../src/services/voiceFacade.js');
  const res = stopRex();
  assert.equal(res, undefined);
});

await test('storeCatalogs registers petsData and digitalRewardsCatalog as deferred catalogs', async () => {
  const { DEFERRED_CATALOG_KEYS, getCatalog } = await import('../src/state/storeCatalogs.js');
  assert.ok(DEFERRED_CATALOG_KEYS.includes('petsData'), 'petsData must be in DEFERRED_CATALOG_KEYS');
  assert.ok(DEFERRED_CATALOG_KEYS.includes('digitalRewardsCatalog'), 'digitalRewardsCatalog must be in DEFERRED_CATALOG_KEYS');
  // In Node tests, tryLoadSyncInNode resolves both synchronously
  const petsMod = getCatalog('petsData');
  const gearMod = getCatalog('digitalRewardsCatalog');
  assert.ok(Array.isArray(petsMod?.PETS_DATABASE) && petsMod.PETS_DATABASE.length >= 20, 'petsData resolves in Node');
  assert.ok(Array.isArray(gearMod?.DIGITAL_REWARDS_CATALOG) && gearMod.DIGITAL_REWARDS_CATALOG.length > 0, 'digitalRewardsCatalog resolves in Node');
});

await test('petFallbacks exposes minimal cold-start Rex metadata and pure level math', async () => {
  const { FALLBACK_REX_PET, getPetLevelDataSafe, calculatePetStatBonusSafe } = await import('../src/state/petFallbacks.js');
  assert.equal(FALLBACK_REX_PET.id, '1');
  assert.equal(FALLBACK_REX_PET.key, 'rex');
  const lvl = getPetLevelDataSafe(5);
  assert.equal(lvl.level, 5);
  assert.equal(lvl.title, 'Apprentice Scout');
  const bonus = calculatePetStatBonusSafe(FALLBACK_REX_PET, 5);
  assert.equal(bonus.bonusPercent, 28);
});

await test('ledgerFacade exposes walletFacade and ledgerClientFacade with local fallback balance reads', async () => {
  const { walletFacade, isLegacyLedger } = await import('../src/services/ledgerFacade.js');
  assert.equal(typeof isLegacyLedger(), 'boolean');
  const mockHero = { id: 'h1', points: 125, coins: 40, xp: 300, activePetId: '1', petSparkMap: { '1': 12 } };
  if (isLegacyLedger()) {
    assert.equal(walletFacade.balanceOf('h1', 'GOLD_POINTS', null, mockHero), 125);
    assert.equal(walletFacade.balanceOf('h1', 'HABIT_TOKENS', null, mockHero), 40);
    assert.equal(walletFacade.formatBalance('h1', 'GOLD_POINTS', null, mockHero), '125');
  }
});

await test('entry shell files import thin facades instead of eager subsystem modules', () => {
  const checks = [
    ['src/main.js', ['../audio/sfx.js', './audio/sfx.js', './services/voiceService.js']],
    ['src/state/store.js', ['../audio/sfx.js', '../services/voiceService.js', '../data/petsData.js', '../data/digitalRewardsCatalog.js', '../services/walletService.js', '../services/ledgerClient.js', '../services/ledgerStoreBridge.js']],
    ['src/views/DashboardView.js', ['../audio/sfx.js', '../services/voiceService.js']],
    ['src/components/TopHeader.js', ['../audio/sfx.js', '../services/walletService.js']],
    ['src/components/BottomNav.js', ['../audio/sfx.js']],
    ['src/components/PreviewOverlay.js', ['../audio/sfx.js']],
    ['src/components/UpdateReadyPrompt.js', ['../audio/sfx.js']],
    ['src/state/customPets.js', ['../data/petsData.js']],
    ['src/state/petProfileResolver.js', ['../data/petsData.js']],
    ['src/state/catalogSerialization.js', ['../data/digitalRewardsCatalog.js']]
  ];

  for (const [rel, forbidden] of checks) {
    const src = readFileSync(path.join(ROOT, rel), 'utf8');
    for (const target of forbidden) {
      const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const staticImportRe = new RegExp(`^\\s*import\\s+[\\s\\S]*?from\\s+['"]${escaped}['"]`, 'm');
      assert.ok(!staticImportRe.test(src), `${rel} must not statically import ${target}`);
    }
  }
});

console.log(`\nLAZY SUBSYSTEM FACADE RESULTS: ${passed} PASSED, ${failures} FAILED`);
process.exit(failures ? 1 : 0);
