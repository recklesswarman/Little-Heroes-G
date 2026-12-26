/**
 * scratch/verify_ledger_photo_proof_and_ui_guards.mjs
 *
 * Verifies:
 * 1. legacyApprovalFromServer maps photo proof metadata cleanly for ParentPortalView.
 * 2. Authoritative submitChoreWithPhoto preserves optimistic coins & pending approval across walletService.subscribe.
 * 3. Legacy ledger mode keeps local submitChoreWithPhoto behavior intact.
 * 4. DashboardView renders Photo Sent (disabled), Pending Review (disabled), and Photo +5 (enabled)
 *    with click guards on pending Habit Islands and Task Forest items.
 * 5. ChorePhotoProofModal skips Sound.fanfare() / confetti when store.submitChoreWithPhoto returns { alreadyDone: true }
 *    and shows an inline status notice instead.
 * 6. ChorePhotoProofModal replaces native alert() on file upload failure with an inline error banner & retry picker.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { store } from '../src/state/store.js';
import { walletService } from '../src/services/walletService.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { legacyApprovalFromServer } from '../src/services/ledgerStoreBridge.js';
import { renderDashboardView, attachDashboardListeners } from '../src/views/DashboardView.js';
import { renderParentPortalView } from '../src/views/ParentPortalView.js';
import { chorePhotoProofModal } from '../src/components/ChorePhotoProofModal.js';
import { aiVisionChoreService } from '../src/services/aiVisionChoreService.js';
import { Sound } from '../src/audio/sfx.js';

async function run() {
  console.log('🧪 Running ledger photo proof & UI guards verification...');

  // 1. Static guard: ChorePhotoProofModal must never call native alert()
  const modalSrc = readFileSync('src/components/ChorePhotoProofModal.js', 'utf8');
  assert.ok(!/\balert\s*\(/.test(modalSrc), 'ChorePhotoProofModal.js must not call native alert()');
  console.log('  ✅ ChorePhotoProofModal contains no native alert() calls');

  // 2. legacyApprovalFromServer maps photo metadata and ParentPortalView renders it
  const hero = store.state.selectedHero || store.state.heroes[0];
  hero.id = 'hero_1';
  hero.name = 'Leo';
  hero.activePetId = '1';
  store.state.selectedHero = hero;

  const mapped = legacyApprovalFromServer({
    id: 'req_photo_1',
    requestId: 'req_photo_1',
    kind: 'task_points',
    heroId: 'hero_1',
    taskId: 'make_bed',
    title: 'Make Your Bed',
    amount: 10,
    tokensAwarded: 15,
    xpAwarded: 35,
    sparksAwarded: 15,
    status: 'pending',
    hasPhotoProof: true,
    photoUrl: 'https://storage.googleapis.com/little-heroes/proofs/bed.jpg',
    aiConfidence: 94,
    aiFeedback: 'Bed looks tidy and pillows are set.',
    badgeEarned: 'Photo Master',
    createdAt: '2026-12-18T12:00:00.000Z'
  }, store);

  assert.equal(mapped.hasPhotoProof, true);
  assert.equal(mapped.photoUrl, 'https://storage.googleapis.com/little-heroes/proofs/bed.jpg');
  assert.equal(mapped.aiConfidence, 94);
  assert.equal(mapped.aiFeedback, 'Bed looks tidy and pillows are set.');
  assert.equal(mapped.badgeEarned, 'Photo Master');

  store.state.pendingApprovals = [mapped];
  store.state.parentPortalUnlocked = true;
  const portalHtml = renderParentPortalView();
  assert.ok(portalHtml.includes('https://storage.googleapis.com/little-heroes/proofs/bed.jpg'), 'ParentPortalView renders photo thumbnail');
  assert.ok(portalHtml.includes('AI Check: 94% Confidence'), 'ParentPortalView renders AI confidence badge');
  assert.ok(portalHtml.includes('+5 Extra'), 'ParentPortalView renders +5 Extra Photo Bonus badge');
  assert.ok(portalHtml.includes('Bed looks tidy and pillows are set.'), 'ParentPortalView renders AI assessment');
  console.log('  ✅ legacyApprovalFromServer and ParentPortalView render synced photo metadata');

  // 3. DashboardView renders Photo Sent (disabled), Pending Review (disabled), and Photo +5 (enabled)
  if (typeof store.completeOnboarding === 'function') store.completeOnboarding({ save: false });
  store.state.habitIslands = [
    { id: 'habit_photo', title: 'Make Bed Habit', desc: 'Tidy up', icon: 'bed', coins: 10, points: 10, xp: 15, zone: 'Habit Islands' },
    { id: 'habit_plain', title: 'Drink Water', desc: 'Stay hydrated', icon: 'water_drop', coins: 10, points: 10, xp: 15, zone: 'Habit Islands' },
    { id: 'habit_open', title: 'Stretch', desc: 'Morning stretch', icon: 'fitness_center', coins: 10, points: 10, xp: 15, zone: 'Habit Islands' }
  ];
  store.state.taskForest = [
    { id: 'task_photo', title: 'Make Your Bed', timeWindow: 'Morning', icon: 'bed', coins: 10, points: 10, xp: 15, zone: 'Task Forest' },
    { id: 'task_plain', title: 'Put Away Toys', timeWindow: 'Afternoon', icon: 'toys', coins: 10, points: 10, xp: 15, zone: 'Task Forest' },
    { id: 'task_open', title: 'Feed the Pet', timeWindow: 'Evening', icon: 'pets', coins: 10, points: 10, xp: 15, zone: 'Task Forest' }
  ];
  store.state.pendingApprovals = [
    { id: 'p1', kidId: 'hero_1', taskId: 'habit_photo', status: 'pending', hasPhotoProof: true, photoUrl: 'https://example.com/1.jpg' },
    { id: 'p2', kidId: 'hero_1', taskId: 'habit_plain', status: 'pending', hasPhotoProof: false },
    { id: 'p3', kidId: 'hero_1', taskId: 'task_photo', status: 'pending', hasPhotoProof: true, photoUrl: 'https://example.com/2.jpg' },
    { id: 'p4', kidId: 'hero_1', taskId: 'task_plain', status: 'pending', hasPhotoProof: false }
  ];

  const dashHtml = renderDashboardView();
  assert.ok(!dashHtml.includes('Photo Added'), 'DashboardView never shows stale "Photo Added" label');
  assert.match(dashHtml, /data-habit-proof-id="habit_photo"[^>]*disabled[\s\S]*?Photo Sent/, 'Pending habit with photo shows disabled Photo Sent');
  assert.match(dashHtml, /data-habit-proof-id="habit_plain"[^>]*disabled[\s\S]*?Pending Review/, 'Pending habit without photo shows disabled Pending Review');
  assert.match(dashHtml, /data-habit-proof-id="habit_open"(?![^>]*disabled)[\s\S]*?Photo \+5/, 'Open habit shows enabled Photo +5');
  assert.match(dashHtml, /data-task-proof-id="task_photo"[^>]*disabled[\s\S]*?Photo Sent/, 'Pending task with photo shows disabled Photo Sent');
  assert.match(dashHtml, /data-task-proof-id="task_plain"[^>]*disabled[\s\S]*?Pending Review/, 'Pending task without photo shows disabled Pending Review');
  assert.match(dashHtml, /data-task-proof-id="task_open"(?![^>]*disabled)[\s\S]*?Photo \+5/, 'Open task shows enabled Photo +5');

  // Verify click handler ignores clicks on pending buttons
  document.body.setMockHtml(dashHtml);
  let clickSoundCount = 0;
  const origClick = Sound.click;
  Sound.click = () => { clickSoundCount += 1; };
  attachDashboardListeners();
  const pendingTaskBtn = document.querySelectorAll('.task-proof-btn').find((b) => b.getAttribute('data-task-proof-id') === 'task_photo');
  assert.ok(pendingTaskBtn, 'found pending task proof button');
  pendingTaskBtn.dispatchEvent({ type: 'click', stopPropagation: () => {} });
  assert.equal(clickSoundCount, 0, 'clicking pending task proof button is ignored');
  Sound.click = origClick;
  console.log('  ✅ DashboardView renders Photo Sent / Pending Review / Photo +5 and ignores pending clicks');

  // 4. Authoritative submitChoreWithPhoto preserves optimistic coins and pending approval across immediate subscribe
  ledgerClient._resetForTest();
  ledgerClient.setActiveHouseholdCode('TESTPHOTO');
  const origUpdateProfile = ledgerClient.updateHeroProfileFields;
  ledgerClient.updateHeroProfileFields = async () => true;
  const calls = [];
  ledgerClient.setCallableForTest(async (payload) => {
    calls.push(payload);
    return { ok: true, txnId: payload.args?.cycleId };
  });
  walletService.setLedgerMode('authoritative');
  walletService._injectSnapshotForTest({
    wallets: {
      hero_1: {
        heroId: 'hero_1',
        version: 2,
        balances: { GOLD_POINTS: 50, HABIT_TOKENS: 100, HERO_XP: 20 },
        held: { GOLD_POINTS: 0 },
        heroLevel: 1,
        pets: { '1': { PET_SPARKS: 10, PET_XP: 20, level: 1 } }
      }
    },
    heroes: [{ id: 'hero_1', name: 'Leo', activePetId: '1' }],
    approvals: [],
    inventory: [],
    fromCache: false
  });
  store.state.pendingApprovals = [];
  store.state.taskCompletionLogs = [];
  store.state.selectedHero.coins = 100;

  const openTask = store.state.taskForest.find((t) => t.id === 'task_open');
  store.submitChoreWithPhoto({
    task: openTask,
    photoUrl: 'https://storage.googleapis.com/little-heroes/proofs/pet.jpg',
    aiConfidence: 96,
    aiFeedback: 'Pet bowl is filled!',
    kidFeedback: 'Great job!',
    badgeEarned: 'Photo Master'
  });

  // Optimistic balance (+10 base + 5 photo = +15) and approval must survive subscribe immediately
  assert.equal(walletService.balanceOf('hero_1', 'HABIT_TOKENS'), 115, 'authoritative submitChoreWithPhoto preserves optimistic tokens via walletService');
  assert.equal(walletService.balanceOf('hero_1', 'HERO_XP'), 50, 'authoritative submitChoreWithPhoto preserves optimistic XP via walletService');
  assert.equal(walletService.balanceOf('hero_1', 'PET_SPARKS', '1'), 25, 'authoritative submitChoreWithPhoto preserves optimistic pet sparks via walletService');
  assert.ok(
    store.state.pendingApprovals.some((r) => r.taskId === 'task_open' && r.hasPhotoProof && r.aiConfidence === 96),
    'authoritative submitChoreWithPhoto preserves optimistic pending approval across subscribe'
  );
  await store.__lastLedgerOp?.catch?.(() => {});
  assert.equal(calls.length, 1, 'sent exactly one recordActivity call');
  assert.equal(calls[0].action, 'recordActivity');
  assert.equal(calls[0].args.photoProof.hasPhotoProof, true);
  assert.equal(calls[0].args.photoProof.photoUrl, 'https://storage.googleapis.com/little-heroes/proofs/pet.jpg');
  assert.equal(calls[0].args.observedTokens, 10, 'observedTokens excludes +5 photo bonus so server does not double-count');
  console.log('  ✅ Authoritative submitChoreWithPhoto routes through recordActivity and preserves optimistic state');

  // 4b. Offline fallback passes the raw base64 data: URL; it must not be forwarded to the
  // ledger callable (server discards it, and it would bloat the persistent outbox).
  const dataUrlTask = { ...openTask, id: 'task_data_url', title: 'Data URL Task', completed: false };
  store.state.taskForest.push(dataUrlTask);
  store.submitChoreWithPhoto({
    task: dataUrlTask,
    photoUrl: 'data:image/jpeg;base64,' + 'A'.repeat(4096),
    aiConfidence: 0,
    aiFeedback: 'Offline'
  });
  await store.__lastLedgerOp?.catch?.(() => {});
  assert.equal(calls.length, 2, 'data URL submission sent one recordActivity call');
  assert.equal(calls[1].args.photoProof.hasPhotoProof, true);
  assert.equal(calls[1].args.photoProof.photoUrl, '', 'base64 data: photo URL is not forwarded to the ledger callable');
  store.state.taskForest = store.state.taskForest.filter((t) => t.id !== 'task_data_url');
  console.log('  ✅ Offline data: photo URLs stay on-device and are not sent to the ledger');

  // 5. Legacy mode still works locally without calling ledgerClient
  walletService.setLedgerMode('legacy');
  const callsBeforeLegacy = calls.length;
  store.state.pendingApprovals = [];
  store.state.taskCompletionLogs = [];
  store.state.selectedHero.coins = 50;
  store.submitChoreWithPhoto({
    task: openTask,
    photoUrl: 'https://storage.googleapis.com/little-heroes/proofs/legacy.jpg',
    aiConfidence: 90,
    aiFeedback: 'Nice work!'
  });
  assert.equal(calls.length, callsBeforeLegacy, 'legacy mode does not call ledgerClient');
  assert.equal(store.state.selectedHero.coins, 65, 'legacy mode adds base + 5 photo bonus locally');
  assert.ok(store.state.pendingApprovals.some((r) => r.taskId === 'task_open' && r.hasPhotoProof), 'legacy mode enqueues local approval');
  console.log('  ✅ Legacy ledger mode remains unchanged');

  // 6. ChorePhotoProofModal skips fanfare/confetti on { alreadyDone: true } and shows inline notice
  let fanfareCount = 0;
  const origFanfare = Sound.fanfare;
  Sound.fanfare = () => { fanfareCount += 1; };
  const origAnalyze = aiVisionChoreService.analyzeChorePhoto;
  aiVisionChoreService.analyzeChorePhoto = async () => ({
    photoUrl: 'https://storage.googleapis.com/little-heroes/proofs/dup.jpg',
    confidenceScore: 95,
    parentRecommendation: 'Already done',
    feedbackForKid: 'Nice!',
    badgeEarned: 'Photo Master'
  });

  chorePhotoProofModal.open(openTask);
  chorePhotoProofModal.photoDataUrl = 'data:image/jpeg;base64,/9j/4AAQ';
  await chorePhotoProofModal.submitProof();
  assert.equal(fanfareCount, 0, 'Sound.fanfare() is skipped when store returns { alreadyDone: true }');
  assert.equal(chorePhotoProofModal.isOpen, true, 'modal stays open with inline status notice when alreadyDone');
  const noticeEl = document.getElementById('chore-inline-notice');
  assert.ok(noticeEl && !noticeEl.classList.contains('hidden'), 'inline status notice is visible');
  assert.ok(noticeEl.innerHTML.includes('already waiting for parent review'), 'inline status notice explains pending state');

  // 7. ChorePhotoProofModal shows inline error banner (no alert()) on invalid file upload
  let alertCalled = false;
  const origAlert = globalThis.alert;
  globalThis.alert = () => { alertCalled = true; };
  await chorePhotoProofModal.handleFileUpload({ type: 'text/plain', name: 'notes.txt', size: 12 });
  assert.equal(alertCalled, false, 'window.alert is never called on unsupported file upload');
  assert.ok(noticeEl && !noticeEl.classList.contains('hidden'), 'inline error banner is visible');
  assert.ok(noticeEl.innerHTML.includes('Choose Another Photo'), 'inline error banner offers retry photo picker');

  globalThis.alert = origAlert;
  Sound.fanfare = origFanfare;
  aiVisionChoreService.analyzeChorePhoto = origAnalyze;
  chorePhotoProofModal.close();
  console.log('  ✅ ChorePhotoProofModal guards alreadyDone celebrations and shows inline error banner');

  // Helper to create a deferred promise for async race testing
  const createDeferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  // Ensure two distinct heroes exist in store.state.heroes for race & attribution tests
  const hero1 = {
    id: 'hero_1',
    name: 'Leo',
    coins: 50,
    points: 20,
    xp: 10,
    xpNext: 100,
    level: 1,
    activePetId: '1',
    unlockedPetIds: ['1']
  };
  const hero2 = {
    id: 'hero_2',
    name: 'Maya',
    coins: 80,
    points: 30,
    xp: 25,
    xpNext: 100,
    level: 1,
    activePetId: '2',
    unlockedPetIds: ['2']
  };
  store.state.heroes = [hero1, hero2];
  store.state.selectedHero = { ...hero1 };

  // 8. Closing ChorePhotoProofModal during pending analysis aborts signal, resets isAnalyzing,
  //    and prevents late resolve OR late reject from crediting coins/approvals/fanfare.
  walletService.setLedgerMode('legacy');
  store.state.pendingApprovals = [];
  store.state.taskCompletionLogs = [];
  store.state.selectedHero.coins = 50;
  const raceTaskClose = { id: 'task_race_close', title: 'Tidy Bookshelf', timeWindow: 'Afternoon', icon: 'menu_book', coins: 10, points: 10, xp: 15, zone: 'Task Forest' };
  store.state.taskForest.push(raceTaskClose);

  let raceFanfareCount = 0;
  Sound.fanfare = () => { raceFanfareCount += 1; };
  let capturedSignal = null;
  let deferred = createDeferred();
  aiVisionChoreService.analyzeChorePhoto = async (params) => {
    capturedSignal = params?.signal || null;
    return deferred.promise;
  };

  chorePhotoProofModal.open(raceTaskClose);
  chorePhotoProofModal.photoDataUrl = 'data:image/jpeg;base64,/9j/4AAQ';
  const closeResolvePromise = chorePhotoProofModal.submitProof();
  assert.equal(chorePhotoProofModal.isAnalyzing, true, 'isAnalyzing is true while analysis is pending');
  assert.ok(capturedSignal && capturedSignal.aborted === false, 'AbortSignal is passed to analyzeChorePhoto');

  chorePhotoProofModal.close();
  assert.equal(chorePhotoProofModal.isAnalyzing, false, 'close() resets isAnalyzing to false');
  assert.equal(capturedSignal.aborted, true, 'close() aborts the active AbortSignal');

  deferred.resolve({
    photoUrl: 'https://storage.googleapis.com/little-heroes/proofs/late.jpg',
    confidenceScore: 98,
    parentRecommendation: 'Looks great',
    feedbackForKid: 'Awesome!',
    badgeEarned: 'Photo Master'
  });
  await closeResolvePromise;

  assert.equal(store.state.selectedHero.coins, 50, 'late resolve after close() does not award coins');
  assert.equal(store.state.pendingApprovals.length, 0, 'late resolve after close() does not enqueue approval');
  assert.equal(store.state.taskCompletionLogs.length, 0, 'late resolve after close() does not write completion log');
  assert.equal(raceFanfareCount, 0, 'late resolve after close() does not play fanfare');

  // Late rejection after close() must also not trigger the offline fallback submit
  deferred = createDeferred();
  chorePhotoProofModal.open(raceTaskClose);
  chorePhotoProofModal.photoDataUrl = 'data:image/jpeg;base64,/9j/4AAQ';
  const closeRejectPromise = chorePhotoProofModal.submitProof();
  chorePhotoProofModal.close();
  deferred.reject(new Error('network timeout after close'));
  await closeRejectPromise;

  assert.equal(store.state.selectedHero.coins, 50, 'late reject after close() does not trigger fallback coins');
  assert.equal(store.state.pendingApprovals.length, 0, 'late reject after close() does not trigger fallback approval');

  // Closing the modal while handleFileUpload() is in flight does not play camera audio or mutate state
  let cameraSfxCount = 0;
  const origCameraSfx = Sound.camera;
  Sound.camera = () => { cameraSfxCount += 1; };
  chorePhotoProofModal.open(raceTaskClose);
  const staleUploadPromise = chorePhotoProofModal.handleFileUpload({ type: 'text/plain', name: 'late.txt', size: 12 });
  chorePhotoProofModal.close();
  await staleUploadPromise;
  assert.equal(cameraSfxCount, 0, 'stale handleFileUpload after close() does not play camera sound');
  assert.equal(chorePhotoProofModal.photoDataUrl, null, 'stale handleFileUpload after close() does not set photoDataUrl');
  Sound.camera = origCameraSfx;
  console.log('  ✅ Closing ChorePhotoProofModal during pending analysis cancels and blocks late resolve/reject');

  // 9. Switching heroes during pending analysis closes modal, aborts signal, and credits neither hero
  store.state.heroes = [{ ...hero1, coins: 50, xp: 10 }, { ...hero2, coins: 80, xp: 25 }];
  store.state.selectedHero = { ...store.state.heroes[0] };
  store.state.pendingApprovals = [];
  store.state.taskCompletionLogs = [];
  raceFanfareCount = 0;
  capturedSignal = null;
  deferred = createDeferred();

  const raceTaskSwitch = { id: 'task_race_switch', title: 'Water Plants', timeWindow: 'Afternoon', icon: 'yard', coins: 10, points: 10, xp: 15, zone: 'Task Forest' };
  store.state.taskForest.push(raceTaskSwitch);

  chorePhotoProofModal.open(raceTaskSwitch);
  assert.ok(document.getElementById('chore-photo-modal-root'), 'modal root is mounted when open');
  chorePhotoProofModal.photoDataUrl = 'data:image/jpeg;base64,/9j/4AAQ';
  const switchPromise = chorePhotoProofModal.submitProof();
  assert.equal(chorePhotoProofModal.isAnalyzing, true);

  store.switchHero('hero_2');
  assert.equal(chorePhotoProofModal.isOpen, false, 'hero switch closes ChorePhotoProofModal');
  assert.equal(chorePhotoProofModal.isAnalyzing, false, 'hero switch resets isAnalyzing');
  assert.equal(document.getElementById('chore-photo-modal-root'), null, 'hero switch unmounts #chore-photo-modal-root');
  assert.equal(capturedSignal.aborted, true, 'hero switch aborts in-flight analysis signal');

  // Reset fanfare count since switchHero plays fanfare
  raceFanfareCount = 0;
  deferred.resolve({
    photoUrl: 'https://storage.googleapis.com/little-heroes/proofs/switch.jpg',
    confidenceScore: 95,
    parentRecommendation: 'Plants watered',
    feedbackForKid: 'Great job!',
    badgeEarned: 'Photo Master'
  });
  await switchPromise;

  const h1AfterSwitch = store.state.heroes.find((h) => h.id === 'hero_1');
  const h2AfterSwitch = store.state.heroes.find((h) => h.id === 'hero_2');
  assert.equal(h1AfterSwitch.coins, 50, 'hero_1 is not credited after switching away mid-analysis');
  assert.equal(h2AfterSwitch.coins, 80, 'hero_2 is not credited by hero_1 stale submission');
  assert.equal(store.state.selectedHero.coins, 80, 'selectedHero (hero_2) is not credited by stale submission');
  assert.equal(store.state.pendingApprovals.length, 0, 'no approval enqueued after hero switch');
  assert.equal(raceFanfareCount, 0, 'no fanfare played when stale submission resolves after hero switch');
  console.log('  ✅ Switching heroes closes ChorePhotoProofModal and blocks cross-profile attribution');

  // 10. Reopening after cancelling an in-flight analysis allows a fresh submission to succeed
  //     while the older cancelled request is ignored.
  store.switchHero('hero_1');
  store.state.pendingApprovals = [];
  store.state.taskCompletionLogs = [];
  store.state.selectedHero.coins = 50;
  const raceTaskReopen = { id: 'task_race_reopen', title: 'Sweep Porch', timeWindow: 'Afternoon', icon: 'cleaning_services', coins: 10, points: 10, xp: 15, zone: 'Task Forest' };
  store.state.taskForest.push(raceTaskReopen);

  const firstDeferred = createDeferred();
  const secondDeferred = createDeferred();
  let analyzeCallIdx = 0;
  aiVisionChoreService.analyzeChorePhoto = async () => {
    analyzeCallIdx += 1;
    return analyzeCallIdx === 1 ? firstDeferred.promise : secondDeferred.promise;
  };

  chorePhotoProofModal.open(raceTaskReopen);
  chorePhotoProofModal.photoDataUrl = 'data:image/jpeg;base64,/9j/4AAQ';
  const firstSubmit = chorePhotoProofModal.submitProof();
  chorePhotoProofModal.close();

  // Reopen immediately and submit again
  chorePhotoProofModal.open(raceTaskReopen);
  assert.equal(chorePhotoProofModal.isAnalyzing, false, 'reopened modal starts with isAnalyzing === false');
  chorePhotoProofModal.photoDataUrl = 'data:image/jpeg;base64,/9j/4AAQ';
  const secondSubmit = chorePhotoProofModal.submitProof();
  assert.equal(analyzeCallIdx, 2, 'reopened modal is not blocked by prior cancelled submission');

  // Resolve stale first request first -> must be ignored
  firstDeferred.resolve({
    photoUrl: 'https://storage.googleapis.com/little-heroes/proofs/stale.jpg',
    confidenceScore: 80,
    parentRecommendation: 'Stale',
    feedbackForKid: 'Stale',
    badgeEarned: 'Stale'
  });
  await firstSubmit;
  assert.equal(store.state.selectedHero.coins, 50, 'stale first request does not credit coins');
  assert.equal(chorePhotoProofModal.isOpen, true, 'stale first request does not close reopened modal');

  // Resolve second request -> must succeed
  secondDeferred.resolve({
    photoUrl: 'https://storage.googleapis.com/little-heroes/proofs/fresh.jpg',
    confidenceScore: 97,
    parentRecommendation: 'Fresh!',
    feedbackForKid: 'Great job!',
    badgeEarned: 'Photo Master'
  });
  await secondSubmit;
  assert.equal(store.state.selectedHero.coins, 65, 'fresh reopened submission credits coins (+10 + 5 bonus)');
  assert.equal(store.state.pendingApprovals.length, 1, 'fresh reopened submission enqueues exactly one approval');
  assert.equal(store.state.pendingApprovals[0].photoUrl, 'https://storage.googleapis.com/little-heroes/proofs/fresh.jpg');
  console.log('  ✅ Reopening after cancel allows fresh submission while ignoring stale analysis');

  // 11. aiVisionChoreService.analyzeChorePhoto respects AbortSignal before compression & offline queueing
  aiVisionChoreService.analyzeChorePhoto = origAnalyze;
  const origCompress = aiVisionChoreService.compressImage;
  const origQueueOffline = aiVisionChoreService.queueOfflineProof;
  let compressCalled = 0;
  let offlineQueueCalled = 0;
  aiVisionChoreService.compressImage = async (src) => {
    compressCalled += 1;
    return src;
  };
  aiVisionChoreService.queueOfflineProof = () => {
    offlineQueueCalled += 1;
  };

  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    () => aiVisionChoreService.analyzeChorePhoto({
      taskId: 'task_abort_1',
      taskTitle: 'Abort Test',
      heroId: 'hero_1',
      heroName: 'Leo',
      photoDataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
      signal: preAborted.signal
    }),
    (err) => err?.name === 'AbortError',
    'pre-aborted signal rejects with AbortError'
  );
  assert.equal(compressCalled, 0, 'pre-aborted signal skips image compression');
  assert.equal(offlineQueueCalled, 0, 'pre-aborted signal skips offline queueing');

  // Abort mid-compression stops before offline queueing
  const midController = new AbortController();
  aiVisionChoreService.compressImage = async (src) => {
    compressCalled += 1;
    midController.abort();
    return src;
  };
  const origOnlineDesc = Object.getOwnPropertyDescriptor(globalThis.navigator, 'onLine');
  Object.defineProperty(globalThis.navigator, 'onLine', { configurable: true, value: false });
  await assert.rejects(
    () => aiVisionChoreService.analyzeChorePhoto({
      taskId: 'task_abort_2',
      taskTitle: 'Abort Mid-Compress',
      heroId: 'hero_1',
      heroName: 'Leo',
      photoDataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
      signal: midController.signal
    }),
    (err) => err?.name === 'AbortError',
    'mid-compression abort rejects with AbortError'
  );
  assert.equal(offlineQueueCalled, 0, 'mid-compression abort stops before queueOfflineProof');
  if (origOnlineDesc) {
    Object.defineProperty(globalThis.navigator, 'onLine', origOnlineDesc);
  }
  aiVisionChoreService.compressImage = origCompress;
  aiVisionChoreService.queueOfflineProof = origQueueOffline;
  console.log('  ✅ aiVisionChoreService.analyzeChorePhoto honors AbortSignal across async stages');

  // 12. Explicit heroId attribution in store.submitChoreWithPhoto (legacy mode)
  walletService.setLedgerMode('legacy');
  store.state.heroes = [
    { ...hero1, coins: 50, xp: 10, activePetId: '1' },
    { ...hero2, coins: 80, xp: 25, activePetId: '2' }
  ];
  store.state.selectedHero = { ...store.state.heroes[1] }; // hero_2 is active
  store.state.pendingApprovals = [];
  store.state.taskCompletionLogs = [];
  const explicitLegacyTask = { id: 'task_explicit_legacy', title: 'Fold Laundry', timeWindow: 'Afternoon', icon: 'checkroom', coins: 10, points: 10, xp: 15, zone: 'Task Forest' };
  store.state.taskForest.push(explicitLegacyTask);

  store.submitChoreWithPhoto({
    task: explicitLegacyTask,
    heroId: 'hero_1',
    photoUrl: 'https://storage.googleapis.com/little-heroes/proofs/hero1_legacy.jpg',
    aiConfidence: 93,
    aiFeedback: 'Neatly folded!'
  });

  const legacyHero1 = store.state.heroes.find((h) => h.id === 'hero_1');
  const legacyHero2 = store.state.heroes.find((h) => h.id === 'hero_2');
  assert.equal(legacyHero1.coins, 65, 'legacy explicit heroId credits hero_1 coins (+10 + 5 bonus)');
  assert.equal(legacyHero1.xp, 40, 'legacy explicit heroId credits hero_1 XP (+15 + 15 bonus)');
  assert.equal(legacyHero2.coins, 80, 'legacy explicit heroId leaves selected hero_2 coins untouched');
  assert.equal(store.state.selectedHero.coins, 80, 'legacy explicit heroId leaves selectedHero coins untouched');
  assert.equal(store.state.taskCompletionLogs[0].heroId, 'hero_1', 'legacy completion log attributes to hero_1');
  assert.equal(store.state.taskCompletionLogs[0].heroName, 'Leo', 'legacy completion log uses hero_1 name');
  assert.equal(store.state.pendingApprovals[0].kidId, 'hero_1', 'legacy pending approval attributes to hero_1');
  assert.equal(store.state.pendingApprovals[0].kidName, 'Leo', 'legacy pending approval uses hero_1 name');
  console.log('  ✅ Explicit heroId attribution works in legacy mode even when another hero is selected');

  // 13. Explicit heroId attribution in authoritative ledger mode
  walletService._resetForTest();
  ledgerClient._resetForTest();
  ledgerClient.setActiveHouseholdCode('TESTPHOTO2');
  const ledgerCalls2 = [];
  ledgerClient.setCallableForTest(async (payload) => {
    ledgerCalls2.push(payload);
    return { ok: true, txnId: payload.args?.cycleId };
  });
  walletService.setLedgerMode('authoritative');
  walletService._injectSnapshotForTest({
    wallets: {
      hero_1: {
        heroId: 'hero_1',
        version: 1,
        balances: { GOLD_POINTS: 20, HABIT_TOKENS: 50, HERO_XP: 10 },
        held: { GOLD_POINTS: 0 },
        heroLevel: 1,
        pets: { '1': { PET_SPARKS: 10, PET_XP: 20, level: 1 } }
      },
      hero_2: {
        heroId: 'hero_2',
        version: 1,
        balances: { GOLD_POINTS: 30, HABIT_TOKENS: 80, HERO_XP: 25 },
        held: { GOLD_POINTS: 0 },
        heroLevel: 1,
        pets: { '2': { PET_SPARKS: 5, PET_XP: 10, level: 1 } }
      }
    },
    heroes: [
      { id: 'hero_1', name: 'Leo', activePetId: '1' },
      { id: 'hero_2', name: 'Maya', activePetId: '2' }
    ],
    approvals: [],
    inventory: [],
    fromCache: false
  });
  store.state.heroes = [
    { ...hero1, coins: 50, xp: 10, activePetId: '1' },
    { ...hero2, coins: 80, xp: 25, activePetId: '2' }
  ];
  store.state.selectedHero = { ...store.state.heroes[1] }; // hero_2 is active
  store.state.pendingApprovals = [];
  store.state.taskCompletionLogs = [];
  const explicitLedgerTask = { id: 'task_explicit_ledger', title: 'Set the Table', timeWindow: 'Evening', icon: 'restaurant', coins: 10, points: 10, xp: 15, zone: 'Task Forest' };
  store.state.taskForest.push(explicitLedgerTask);

  store.submitChoreWithPhoto({
    task: explicitLedgerTask,
    heroId: 'hero_1',
    photoUrl: 'https://storage.googleapis.com/little-heroes/proofs/hero1_ledger.jpg',
    aiConfidence: 95,
    aiFeedback: 'Table looks great!'
  });

  assert.equal(walletService.balanceOf('hero_1', 'HABIT_TOKENS'), 65, 'authoritative explicit heroId credits hero_1 optimistic tokens');
  assert.equal(walletService.balanceOf('hero_2', 'HABIT_TOKENS'), 80, 'authoritative explicit heroId leaves selected hero_2 tokens untouched');
  assert.equal(walletService.balanceOf('hero_1', 'PET_SPARKS', '1'), 25, 'authoritative explicit heroId credits hero_1 pet sparks');
  assert.equal(walletService.balanceOf('hero_2', 'PET_SPARKS', '2'), 5, 'authoritative explicit heroId leaves hero_2 pet sparks untouched');
  assert.ok(
    store.state.pendingApprovals.some((r) => r.taskId === 'task_explicit_ledger' && r.kidId === 'hero_1' && r.kidName === 'Leo'),
    'authoritative optimistic approval attributes to hero_1 (Leo)'
  );
  await store.__lastLedgerOp?.catch?.(() => {});
  assert.equal(ledgerCalls2.length, 1, 'authoritative explicit heroId sent one recordActivity call');
  assert.equal(ledgerCalls2[0].action, 'recordActivity');
  assert.equal(ledgerCalls2[0].args.heroId, 'hero_1', 'recordActivity targets explicit hero_1');
  assert.equal(ledgerCalls2[0].args.petId, '1', 'recordActivity targets hero_1 active petId');
  console.log('  ✅ Explicit heroId attribution works in authoritative ledger mode');

  Sound.fanfare = origFanfare;
  ledgerClient.updateHeroProfileFields = origUpdateProfile;
  walletService.setLedgerMode('legacy');

  console.log('🎉 Ledger photo proof & UI guards verification passed!');
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
