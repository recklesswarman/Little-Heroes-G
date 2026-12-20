/**
 * scratch/verify_startup_perf_and_auth_gate.mjs
 *
 * Verifies startup performance & auth-gate optimizations:
 * 1. Blocking !state.isAuthReady CONNECTING splash removed; LandingAuthModal renders immediately on cold load
 * 2. OAuth redirect pending flag uses sessionStorage with TTL so only active redirects show a sign-in state
 * 3. Anonymous Firebase auth is lazy (no top-level ensureAuthReady() in firebase.js) and handleAuthUser skips
 *    Firestore lookup / authentication for anonymous sessions
 * 4. Calendar sync is gated on configured household + syncCode
 * 5. Duplicate warmUpVoiceEngine() and redundant dynamic heroAgentService import removed from main.js;
 *    voiceService defers IDB hydration and speechSynthesis.getVoices()
 * 6. Default hero avatar served locally as WebP with explicit image sizing/decoding/fetchpriority hints
 *    while preserving safeImageUrl fallback for returning users with external URLs
 */

import './setup_mock_env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    failed++;
  }
}

console.log('\n⚡ --- Running Startup Auth Gate & Deferred Services Verification Suite --- ⚡\n');

const mainSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/main.js'), 'utf8');
const firebaseSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/config/firebase.js'), 'utf8');
const authServiceSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/services/firebaseAuthService.js'), 'utf8');
const voiceServiceSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/services/voiceService.js'), 'utf8');
const topHeaderSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/TopHeader.js'), 'utf8');
const dashboardSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/views/DashboardView.js'), 'utf8');

await test('1. Blocking startup CONNECTING splash and 1200ms auth timeout are removed', async () => {
  assert.ok(!mainSrc.includes('!state.isAuthReady'), 'main.js must not gate rendering on !state.isAuthReady');
  assert.ok(!mainSrc.includes('CONNECTING'), 'main.js must not render the second CONNECTING splash');
  assert.ok(!authServiceSrc.includes('1200'), 'firebaseAuthService.js must not set a 1200ms isAuthReady timeout');

  const { store } = await import('../src/state/store.js');
  assert.equal(store.getState().isAuthReady, true, 'defaultState.isAuthReady must initialize to true');

  const { renderLandingAuthModal } = await import('../src/components/LandingAuthModal.js');
  const html = renderLandingAuthModal();
  assert.ok(html.includes('landing-auth-modal-root'), 'LandingAuthModal renders immediately on unauthenticated cold load');
});

await test('2. OAuth redirect pending flag uses sessionStorage and respects TTL', async () => {
  assert.ok(authServiceSrc.includes('OAUTH_REDIRECT_PENDING_KEY'), 'firebaseAuthService defines OAUTH_REDIRECT_PENDING_KEY');
  assert.ok(authServiceSrc.includes('setOAuthRedirectPending()'), 'signInWithRedirect sets sessionStorage flag before redirecting');
  assert.ok(mainSrc.includes('isOAuthRedirectPending'), 'main.js gates sign-in state strictly on active OAuth redirect');

  const storeMap = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
    setItem: (k, v) => storeMap.set(k, String(v)),
    removeItem: (k) => storeMap.delete(k)
  };

  const { OAUTH_REDIRECT_PENDING_KEY, isOAuthRedirectPending } = await import('../src/services/firebaseAuthService.js');
  assert.equal(isOAuthRedirectPending(), false, 'no pending redirect on clean cold load');

  sessionStorage.setItem(OAUTH_REDIRECT_PENDING_KEY, String(Date.now()));
  assert.equal(isOAuthRedirectPending(), true, 'active redirect flag returns true');

  sessionStorage.setItem(OAUTH_REDIRECT_PENDING_KEY, String(Date.now() - 10 * 60 * 1000));
  assert.equal(isOAuthRedirectPending(), false, 'stale redirect flag expires automatically');
  assert.equal(sessionStorage.getItem(OAUTH_REDIRECT_PENDING_KEY), null, 'expired flag is cleaned up');
});

await test('3. Anonymous Firebase auth is lazy and skips Firestore household lookup', async () => {
  assert.ok(!/^\s*ensureAuthReady\s*\(/m.test(firebaseSrc), 'firebase.js must not invoke ensureAuthReady() at module top level');

  const { store } = await import('../src/state/store.js');
  const { firebaseAuth } = await import('../src/services/firebaseAuthService.js');
  const { persistentLink } = await import('../src/services/persistentLinkService.js');

  let lookupCalls = 0;
  const origLookup = persistentLink.lookupHouseholdForUser;
  persistentLink.lookupHouseholdForUser = async (...args) => {
    lookupCalls++;
    return origLookup.apply(persistentLink, args);
  };

  try {
    const state = store.getState();
    state.isAuthenticated = false;
    state.isHouseholdConfigured = false;
    state.householdSetupStep = 'auth';
    state.household.syncCode = '';
    delete state.household.parentUser;
    state.heroes = [{ id: 'hero_1', name: 'Little Hero', points: 0, coins: 0, level: 1 }];
    persistentLink.clearSession();

    await firebaseAuth.handleAuthUser({ uid: 'anon_uid_test_1', isAnonymous: true, email: null, displayName: null });

    assert.equal(lookupCalls, 0, 'anonymous session must not call persistentLink.lookupHouseholdForUser');
    assert.equal(state.isAuthenticated, false, 'anonymous session must not authenticate an unconfigured device');
    assert.equal(state.householdSetupStep, 'auth', 'unconfigured anonymous session stays on auth wall');
    assert.equal(state.household.parentUser, undefined, 'anonymous user must not populate household.parentUser');
  } finally {
    persistentLink.lookupHouseholdForUser = origLookup;
  }
});

await test('4. Calendar sync is gated on configured household and syncCode', async () => {
  assert.ok(mainSrc.includes('startupState.isHouseholdConfigured && startupState.household?.syncCode'), 'main.js gates startFamilyCalendarSync on configured household');

  const { store } = await import('../src/state/store.js');
  const { startFamilyCalendarSync } = await import('../src/services/familyCalendarService.js');

  let scheduledTimeouts = 0;
  let scheduledIntervals = 0;
  const origSetTimeout = globalThis.setTimeout;
  const origSetInterval = globalThis.setInterval;
  globalThis.setTimeout = (...args) => { scheduledTimeouts++; return 1; };
  globalThis.setInterval = (...args) => { scheduledIntervals++; return 2; };

  try {
    const state = store.getState();
    state.isHouseholdConfigured = false;
    state.household.syncCode = '';
    startFamilyCalendarSync();
    assert.equal(scheduledTimeouts, 0, 'unconfigured household must not schedule calendar sync timeout');
    assert.equal(scheduledIntervals, 0, 'unconfigured household must not schedule calendar sync interval');

    // The retired shared code is not a household: such a device stays local-only.
    state.isHouseholdConfigured = true;
    state.household.syncCode = 'HERO-8842';
    startFamilyCalendarSync();
    assert.equal(scheduledTimeouts + scheduledIntervals, 0, 'retired shared household code must not start calendar sync');

    state.household.syncCode = 'HERO-1234';
    startFamilyCalendarSync();
    assert.equal(scheduledTimeouts, 1, 'configured household schedules initial calendar sync');
    assert.equal(scheduledIntervals, 1, 'configured household schedules recurring calendar sync');
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.setInterval = origSetInterval;
  }
});

await test('5. Duplicate voice warmup, eager IDB/getVoices, and redundant heroAgentService dynamic import are removed', () => {
  assert.ok(!mainSrc.includes('warmUpVoiceEngine()'), 'main.js must not call duplicate warmUpVoiceEngine()');
  assert.ok(!/^\s*import\(['"]\.\/services\/heroAgentService\.js['"]\)/m.test(mainSrc), 'main.js must not eagerly import heroAgentService.js at startup');
  assert.ok(voiceServiceSrc.includes('requestIdleCallback'), 'voiceService.js defers startup voice enumeration via requestIdleCallback');
  assert.ok(!voiceServiceSrc.includes('hydrateAudioCacheFromIdb'), 'voiceService.js does not eagerly hydrate removed IndexedDB audio cache');
});

await test('6. Default hero avatar is a local WebP and initial Dashboard/TopHeader images have sizing & priority hints', async () => {
  const { store, KID_AVATARS } = await import('../src/state/store.js');
  const { safeImageUrl } = await import('../src/utils/safeImageUrl.js');
  const { renderTopHeader } = await import('../src/components/TopHeader.js');
  const { renderDashboardView } = await import('../src/views/DashboardView.js');

  const expectedLocalPath = 'assets/avatars/dragon-explorer.webp';
  const diskPath = path.join(REPO_ROOT, 'public', expectedLocalPath);
  assert.ok(fs.existsSync(diskPath), `local default avatar exists at public/${expectedLocalPath}`);
  const bytes = fs.statSync(diskPath).size;
  assert.ok(bytes > 500 && bytes < 30 * 1024, `local default avatar WebP is compact (${bytes} bytes)`);

  assert.equal(KID_AVATARS[0].url, expectedLocalPath, 'KID_AVATARS[0].url points to local WebP');
  const state = store.getState();
  state.selectedHero.avatar = KID_AVATARS[0].url;
  assert.equal(safeImageUrl(expectedLocalPath), expectedLocalPath, 'safeImageUrl accepts local WebP avatar path');

  const legacyExternalUrl = 'https://lh3.googleusercontent.com/aida-public/example-legacy-avatar';
  assert.equal(safeImageUrl(legacyExternalUrl, KID_AVATARS[0].url), legacyExternalUrl, 'safeImageUrl preserves saved legacy external avatar URLs for returning users');
  assert.equal(safeImageUrl('javascript:alert(1)', KID_AVATARS[0].url), expectedLocalPath, 'safeImageUrl falls back to local WebP for unsafe URLs');

  const headerHtml = renderTopHeader();
  assert.ok(headerHtml.includes('width="44" height="44" decoding="async"'), 'TopHeader avatar img has width, height, and decoding="async"');
  assert.ok(headerHtml.includes(expectedLocalPath), 'TopHeader renders local WebP default avatar');

  const starterDashHtml = renderDashboardView();
  assert.ok(starterDashHtml.includes('id="dash-hero-avatar-img"') && starterDashHtml.includes('width="48" height="48" decoding="async" fetchpriority="high"'), 'Starter dashboard hero avatar has width, height, decoding="async", and fetchpriority="high"');

  state.household.onboardingStage = 'completed';
  state.selectedHero.onboardingStage = 'completed';
  state.selectedHero.hasChosenStarterPet = true;
  state.selectedHero.unlockedPetIds = ['1'];
  state.selectedHero.activePetId = '1';
  const dashHtml = renderDashboardView();
  assert.ok(dashHtml.includes('id="dash-hero-avatar-img"') && dashHtml.includes('width="48" height="48" decoding="async" fetchpriority="high"'), 'Dashboard hero avatar has width, height, decoding="async", and fetchpriority="high"');
  assert.ok(dashHtml.includes('id="dash-active-pet-img"') && dashHtml.includes('width="44" height="44" decoding="async" fetchpriority="high"'), 'Dashboard active pet img has width, height, decoding="async", and fetchpriority="high"');
  assert.ok(topHeaderSrc.includes('decoding="async"') && dashboardSrc.includes('fetchpriority="high"'), 'Source templates contain image hints');
});

await test('2b. A pending redirect sign-in never strands the parent on the progress screen', () => {
  const bootstrapSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/services/cloudBootstrap.js'), 'utf8');
  assert.ok(/releasePendingRedirectSignIn\(\);\s*\r?\n\s*return \{ isFirebaseAvailable: false/.test(bootstrapSrc), 'cloudBootstrap drops the pending flag when the cloud chunk fails to load');
  assert.ok(bootstrapSrc.includes('if (!firebaseCfg.isFirebaseAvailable) releasePendingRedirectSignIn();'), 'cloudBootstrap drops the pending flag when Firebase is unavailable');
  assert.ok(/if \(isOAuthRedirectPending\(\)\) \{\s*\r?\n\s*setTimeout\(/.test(mainSrc) && mainSrc.includes('}, 20000);'), 'main.js gives a hung redirect 20 seconds, then shows the sign-in screen again');
});

await test('7. Kids who picked the Dragon Explorer before keep it (old saved URL still matches)', async () => {
  const { KID_AVATARS, findKidAvatarByUrl } = await import('../src/state/store.js');
  const { heroSheetLook } = await import('../src/services/storySheetLook.js');
  const oldUrl = KID_AVATARS[0].legacyUrls?.[0];
  assert.ok(oldUrl && oldUrl.startsWith('https://lh3.googleusercontent.com/'), 'the old Dragon Explorer URL is kept as a legacy URL');
  assert.equal(findKidAvatarByUrl(oldUrl)?.id, 'avatar_dragon', 'old saved URL resolves to the Dragon Explorer avatar');
  assert.equal(findKidAvatarByUrl(KID_AVATARS[0].url)?.id, 'avatar_dragon', 'new local URL resolves to the Dragon Explorer avatar');
  assert.equal(findKidAvatarByUrl('https://example.com/custom.png'), null, 'a custom avatar is not a built-in one');
  const oldLook = heroSheetLook({ id: 'hero_old', avatar: oldUrl });
  const newLook = heroSheetLook({ id: 'hero_old', avatar: KID_AVATARS[0].url });
  assert.deepEqual(oldLook, newLook, 'story picture look is the same for the old and the new URL');
});

console.log(`\n=============================================`);
console.log(`STARTUP PERF SUITE: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);

process.exit(failed > 0 ? 1 : 0);
