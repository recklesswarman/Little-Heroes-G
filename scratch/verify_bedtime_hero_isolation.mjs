/**
 * scratch/verify_bedtime_hero_isolation.mjs
 *
 * Verifies per-hero isolation of Bedtime Sanctuary sessions:
 * 1. Local per-hero bedtime session drafts swap cleanly across switchHero() without leakage.
 * 2. Pajamas completion is log-backed per hero (with offline local fallback) so Sibling A
 *    completing pajamas never blocks Sibling B from completing and earning rewards/approvals.
 * 3. buildCloudStateSnapshot omits bedtimeSanctuaryState, RETIRED_SNAPSHOT_KEYS retires it,
 *    AUTHORITATIVE_FORBIDDEN_KEYS is untouched, and applyRemoteState ignores remote copies.
 * 4. Per-child bedtime narrator voice overrides in parentSettings.bedtimeNarratorPetIdByHero
 *    (including SettingsTabPanel UI + legacy scalar fallback).
 * 5. buildChildStoryContext(heroId) and buildTodayAdventureChips(heroId) read daytime
 *    expeditions from the target child's hero.expeditionHistory even when non-active.
 */
import './setup_mock_env.js';
import assert from 'node:assert';

let passed = 0;
let failed = 0;

async function check(desc, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${desc}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${desc} -> ${err.message}`);
    failed++;
  }
}

async function run() {
  console.log('🧪 Bedtime Hero Isolation Verification\n');

  const { store, BEDTIME_SESSIONS_STORAGE_KEY } = await import('../src/state/store.js');
  const {
    buildCloudStateSnapshot,
    RETIRED_SNAPSHOT_KEYS,
    AUTHORITATIVE_FORBIDDEN_KEYS
  } = await import('../src/services/firestoreSyncService.js');
  const {
    resolveBedtimeNarratorPetId,
    buildChildStoryContext,
    buildTodayAdventureChips
  } = await import('../src/services/bedtimeStoryService.js');
  const { renderBedtimeStoryView } = await import('../src/views/BedtimeStoryView.js');
  const { renderParentPortalView, setActiveAdminTab, attachParentPortalListeners } = await import('../src/views/ParentPortalView.js');
  const { setActiveSettingsSection } = await import('../src/views/SettingsTabPanel.js');
  const { OTHER_PARENT_SETTING_KEYS } = await import('../src/data/parentSettingsSchema.js');

  // Set up two distinct siblings
  const heroA = {
    id: 'hero_sibling_a',
    name: 'Milo',
    role: 'Star Explorer',
    avatar: '',
    level: 3,
    coins: 50,
    tokens: 50,
    xp: 20,
    sparks: 10,
    activePetId: '1',
    unlockedPetIds: ['1', '2'],
    bedtimeHistory: [],
    expeditionHistory: []
  };
  const heroB = {
    id: 'hero_sibling_b',
    name: 'Nora',
    role: 'Cloud Ranger',
    avatar: '',
    level: 4,
    coins: 80,
    tokens: 80,
    xp: 40,
    sparks: 15,
    activePetId: '6',
    unlockedPetIds: ['6', '7'],
    bedtimeHistory: [],
    expeditionHistory: []
  };

  store.state.heroes = [heroA, heroB];
  store.state.selectedHero = { ...heroA };
  store.state.selectedKidId = heroA.id;
  store.state.taskCompletionLogs = [];
  store.state.pendingApprovals = [];
  store._bedtimeSanctuaryByHero = {};
  store.state.bedtimeSanctuaryState = undefined;
  delete store.state.parentSettings.bedtimeNarratorPetId;
  delete store.state.parentSettings.bedtimeNarratorPetIdByHero;

  // 1. Hero switching preserves each child's local bedtime draft without leakage
  await check('switchHero isolates and restores each sibling draft (moral, wish, realm, narration, autoRead, step)', () => {
    store.updateBedtimeSanctuaryState({
      currentStep: 3,
      selectedMoralId: 'kindness_share',
      customBedtimeWish: 'Blue rocket blanket',
      selectedRealmId: 'ocean',
      narrationMode: 'parent',
      autoReadMode: false
    });

    assert.strictEqual(store.state.bedtimeSanctuaryState.selectedRealmId, 'ocean');
    assert.strictEqual(store.state.bedtimeSanctuaryState.customBedtimeWish, 'Blue rocket blanket');

    // Switch to Sibling B: must get fresh defaults, NOT Sibling A's choices
    store.switchHero(heroB.id);
    const bInitial = store.getBedtimeSanctuaryState();
    assert.strictEqual(bInitial.selectedMoralId, 'brave_dark');
    assert.strictEqual(bInitial.customBedtimeWish, '');
    assert.strictEqual(bInitial.selectedRealmId, 'space');
    assert.strictEqual(bInitial.narrationMode, 'rex');
    assert.strictEqual(bInitial.autoReadMode, true);
    assert.strictEqual(bInitial.currentStep, 1);
    assert.strictEqual(store.state.bedtimeSanctuaryState, bInitial);

    // Customize Sibling B
    store.updateBedtimeSanctuaryState({
      currentStep: 2,
      selectedMoralId: 'patience_calm',
      customBedtimeWish: 'Fluffy star pillow',
      selectedRealmId: 'forest',
      narrationMode: 'rex',
      autoReadMode: true
    });

    // Verify BedtimeStoryView renders Sibling B's draft
    const htmlB = renderBedtimeStoryView();
    assert.ok(htmlB.includes('Fluffy star pillow'), 'Sibling B wish should render');
    assert.ok(!htmlB.includes('Blue rocket blanket'), 'Sibling A wish must not leak into Sibling B view');

    // Switch back to Sibling A: must restore Sibling A's exact draft
    store.switchHero(heroA.id);
    const aRestored = store.getBedtimeSanctuaryState();
    assert.strictEqual(aRestored.selectedMoralId, 'kindness_share');
    assert.strictEqual(aRestored.customBedtimeWish, 'Blue rocket blanket');
    assert.strictEqual(aRestored.selectedRealmId, 'ocean');
    assert.strictEqual(aRestored.narrationMode, 'parent');
    assert.strictEqual(aRestored.autoReadMode, false);
    assert.strictEqual(aRestored.currentStep, 3);
    assert.strictEqual(store.state.bedtimeSanctuaryState, aRestored);

    const htmlA = renderBedtimeStoryView();
    assert.ok(htmlA.includes('Blue rocket blanket'), 'Sibling A wish should restore in view');
    assert.ok(!htmlA.includes('Fluffy star pillow'), 'Sibling B wish must not leak into Sibling A view');

    // Verify local persistence key stored both heroes
    const persisted = JSON.parse(localStorage.getItem(BEDTIME_SESSIONS_STORAGE_KEY) || '{}');
    assert.strictEqual(persisted[heroA.id]?.selectedRealmId, 'ocean');
    assert.strictEqual(persisted[heroB.id]?.selectedRealmId, 'forest');
  });

  // 2. Completing pajamas for Sibling A leaves Sibling B uncompleted and allows full rewards + approval
  await check('completePajamasTidyStep is isolated per sibling and rewards/approvals work for both', () => {
    store.switchHero(heroA.id);
    store.state.taskCompletionLogs = [];
    store.state.pendingApprovals = [];
    store.updateBedtimeSanctuaryState({ pajamasCompletedDate: null }, heroA.id);
    store.updateBedtimeSanctuaryState({ pajamasCompletedDate: null }, heroB.id);

    const aCoinsBefore = store.state.selectedHero.coins;
    const aXpBefore = store.state.selectedHero.xp;
    const resA = store.completePajamasTidyStep();
    assert.strictEqual(resA.success, true);
    assert.strictEqual(store.isPajamasCompletedToday(heroA.id), true);
    assert.strictEqual(store.isPajamasCompletedToday(heroB.id), false);
    assert.strictEqual(store.state.selectedHero.coins, aCoinsBefore + 15);
    assert.strictEqual(store.state.selectedHero.xp, aXpBefore + 10);

    // Switch to Sibling B: BedtimeStoryView must still show Step 2 uncompleted
    store.switchHero(heroB.id);
    const htmlBBefore = renderBedtimeStoryView();
    assert.ok(htmlBBefore.includes('Tidy & Put on Pajamas (+15 🪙)'), 'Sibling B pajamas step must remain uncompleted');

    const bCoinsBefore = store.state.selectedHero.coins;
    const bXpBefore = store.state.selectedHero.xp;
    const bSparksBefore = store.state.selectedHero.petSparkMap?.[store.state.selectedHero.activePetId] || 0;
    const resB = store.completePajamasTidyStep();
    assert.strictEqual(resB.success, true);
    assert.strictEqual(store.isPajamasCompletedToday(heroB.id), true);
    assert.strictEqual(store.state.selectedHero.coins, bCoinsBefore + 15);
    assert.strictEqual(store.state.selectedHero.xp, bXpBefore + 10);
    assert.ok((store.state.selectedHero.petSparkMap?.[store.state.selectedHero.activePetId] || 0) >= bSparksBefore + 10, 'Sibling B pet sparks awarded');

    const approvals = store.state.pendingApprovals.filter(a => a.taskId === 'pajamas_tidy');
    assert.strictEqual(approvals.length, 2, 'Both siblings must have pending parent approvals');
    assert.ok(approvals.some(a => a.kidId === heroA.id), 'Approval for Sibling A');
    assert.ok(approvals.some(a => a.kidId === heroB.id), 'Approval for Sibling B');

    const htmlBAfter = renderBedtimeStoryView();
    assert.ok(htmlBAfter.includes('Pajamas On (+15 🪙)'), 'Sibling B pajamas step should now show completed');
  });

  await check('isPajamasCompletedToday reads synced pajamas_tidy logs, ignores clean_toys, and falls back to local date offline', () => {
    const todayIso = new Date().toISOString();
    store.updateBedtimeSanctuaryState({ pajamasCompletedDate: null }, heroA.id);
    store.updateBedtimeSanctuaryState({ pajamasCompletedDate: null }, heroB.id);

    // Unrelated clean_toys log must NOT mark pajamas done
    store.state.taskCompletionLogs = [
      { id: 'c_toys', taskId: 'clean_toys', heroId: heroA.id, completedAt: todayIso, status: 'approved' }
    ];
    assert.strictEqual(store.isPajamasCompletedToday(heroA.id), false);

    // Synced pajamas_tidy log for Sibling A marks only Sibling A done even without local pajamasCompletedDate
    store.state.taskCompletionLogs = [
      { id: 'c_pj_a', taskId: 'pajamas_tidy', heroId: heroA.id, completedAt: todayIso, status: 'pending' }
    ];
    assert.strictEqual(store.isPajamasCompletedToday(heroA.id), true);
    assert.strictEqual(store.isPajamasCompletedToday(heroB.id), false);

    // Offline fallback: empty logs, local pajamasCompletedDate set only on Sibling B
    store.state.taskCompletionLogs = [];
    store.updateBedtimeSanctuaryState({ pajamasCompletedDate: new Date().toDateString() }, heroB.id);
    assert.strictEqual(store.isPajamasCompletedToday(heroA.id), false);
    assert.strictEqual(store.isPajamasCompletedToday(heroB.id), true);
  });

  // 3. Cloud snapshot exclusion, retirement, and remote-apply isolation
  await check('buildCloudStateSnapshot omits bedtimeSanctuaryState, RETIRED_SNAPSHOT_KEYS retires it, and applyRemoteState ignores it', () => {
    const legacySnap = buildCloudStateSnapshot(store.state, { includeDeletes: false, authoritative: false });
    const authSnap = buildCloudStateSnapshot(store.state, { includeDeletes: false, authoritative: true });
    assert.strictEqual('bedtimeSanctuaryState' in legacySnap, false, 'legacy snapshot must omit bedtimeSanctuaryState');
    assert.strictEqual('bedtimeSanctuaryState' in authSnap, false, 'authoritative snapshot must omit bedtimeSanctuaryState');
    assert.ok(RETIRED_SNAPSHOT_KEYS.includes('bedtimeSanctuaryState'), 'RETIRED_SNAPSHOT_KEYS must include bedtimeSanctuaryState');
    assert.strictEqual(AUTHORITATIVE_FORBIDDEN_KEYS.has('bedtimeSanctuaryState'), false, 'AUTHORITATIVE_FORBIDDEN_KEYS must remain untouched');

    store.switchHero(heroA.id);
    store.updateBedtimeSanctuaryState({
      selectedMoralId: 'kindness_share',
      customBedtimeWish: 'Local phone wish',
      selectedRealmId: 'ocean'
    });
    store.hydrateFromCloud({
      stateSnapshot: {
        bedtimeSanctuaryState: {
          currentStep: 3,
          pajamasCompletedDate: new Date().toDateString(),
          selectedMoralId: 'brave_dark',
          customBedtimeWish: 'Foreign tablet wish',
          selectedRealmId: 'castle',
          narrationMode: 'rex',
          autoReadMode: true
        }
      }
    });
    const afterRemote = store.getBedtimeSanctuaryState(heroA.id);
    assert.strictEqual(afterRemote.customBedtimeWish, 'Local phone wish', 'remote stateSnapshot must not overwrite local draft');
    assert.strictEqual(afterRemote.selectedRealmId, 'ocean', 'remote stateSnapshot must not overwrite local realm');
  });

  // 4. Per-child narrator voice map with legacy fallback and SettingsTabPanel integration
  await check('per-child bedtimeNarratorPetIdByHero works with legacy scalar fallback and SettingsTabPanel updates only selected child', () => {
    assert.ok(OTHER_PARENT_SETTING_KEYS.includes('bedtimeNarratorPetIdByHero'), 'schema must list bedtimeNarratorPetIdByHero');
    delete store.state.parentSettings.bedtimeNarratorPetIdByHero;
    store.state.parentSettings.bedtimeNarratorPetId = 'stego';

    // Both siblings inherit legacy scalar when no per-child entry exists
    assert.strictEqual(resolveBedtimeNarratorPetId('raptor', heroA.id), 'stego');
    assert.strictEqual(resolveBedtimeNarratorPetId('raptor', heroB.id), 'stego');

    // Setting Sibling A via SettingsTabPanel updates only Sibling A
    store.switchHero(heroA.id);
    setActiveAdminTab('settings');
    setActiveSettingsSection('routines');
    const html = renderParentPortalView();
    assert.ok(html.includes(`data-bedtime-voice-hero-id="${heroA.id}"`), 'SettingsTabPanel must tag buttons with selected heroId');
    document.body.setMockHtml(html);
    attachParentPortalListeners();

    const lunaBtn = Array.from(document.querySelectorAll('.bedtime-voice-select-btn'))
      .find(b => b.getAttribute('data-bedtime-voice-pet-id') === '2');
    assert.ok(lunaBtn, 'Should find pet id 2 narrator button');
    lunaBtn.click();

    assert.strictEqual(store.state.parentSettings.bedtimeNarratorPetIdByHero?.[heroA.id], '2');
    assert.strictEqual(resolveBedtimeNarratorPetId('raptor', heroA.id), '2');
    assert.strictEqual(resolveBedtimeNarratorPetId('raptor', heroB.id), 'stego', 'Sibling B must still fall back to legacy scalar');

    // Clearing Sibling B to null ("Match Active Companion") overrides the legacy scalar for Sibling B only
    store.setBedtimeNarratorPetId(null, heroB.id);
    assert.strictEqual(resolveBedtimeNarratorPetId('raptor', heroB.id), 'raptor', 'Explicit null for Sibling B uses active companion');
    assert.strictEqual(resolveBedtimeNarratorPetId('raptor', heroA.id), '2', 'Sibling A override stays intact');
  });

  // 5. Non-active hero expedition lookup in buildChildStoryContext & buildTodayAdventureChips
  await check('buildChildStoryContext and buildTodayAdventureChips read expeditions from target hero even when non-active', () => {
    const now = Date.now();
    store.switchHero(heroA.id);
    const activeHeroRef = store.state.heroes.find(h => h.id === heroA.id);
    const otherHeroRef = store.state.heroes.find(h => h.id === heroB.id);

    activeHeroRef.expeditionHistory = [
      { id: 'exp_a', heroId: heroA.id, petName: 'Rex the T-Rex', biomeName: 'Lava Ridge', claimedAt: now }
    ];
    otherHeroRef.expeditionHistory = [
      { id: 'exp_b', heroId: heroB.id, petName: 'Luna the Unicorn', biomeName: 'Starlight Lagoon', claimedAt: now }
    ];
    // Mirror only active hero (heroA) onto state.expeditionHistory
    store.state.selectedHero.expeditionHistory = [...activeHeroRef.expeditionHistory];
    store.state.expeditionHistory = [...activeHeroRef.expeditionHistory];
    store.state.taskCompletionLogs = [];

    // Query non-active heroB directly
    const ctxB = buildChildStoryContext(heroB.id, { now });
    assert.deepStrictEqual(ctxB.daytimeAccomplishments.expeditions, ["Luna's Starlight Lagoon Expedition"]);

    const chipsB = buildTodayAdventureChips(heroB.id, { now });
    assert.ok(chipsB.some(c => c.kind === 'expedition' && c.label === "Luna's Starlight Lagoon Expedition"), 'chips for non-active heroB must include heroB expedition');
    assert.ok(!chipsB.some(c => c.label.includes('Lava Ridge')), 'active heroA expedition must not leak into heroB chips');
  });

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exitCode = 1;
  process.exit(process.exitCode || 0);
}

run().catch((err) => {
  console.error('❌ Test suite crashed:', err);
  process.exit(1);
});
