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

  console.log('🎉 Ledger photo proof & UI guards verification passed!');
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
