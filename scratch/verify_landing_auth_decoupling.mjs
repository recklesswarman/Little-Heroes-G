/**
 * scratch/verify_landing_auth_decoupling.mjs
 *
 * Regression test verifying LandingAuthModal and parentAuthPanel stay decoupled
 * from deferred auth, audio, voice, and Create-Household wizard modules:
 * 1. Static imports in LandingAuthModal.js and parentAuthPanel.js exclude
 *    firebaseAuthService.js, sfx.js, voiceService.js, petsData.js,
 *    HeroPersonalizationPanel.js, heroPersonalizationPresets.js, and
 *    landingCreateWizardSteps.js.
 * 2. Both modules use the cold-start facades (soundFacade.js / voiceFacade.js)
 *    and load firebaseAuthService.js / landingCreateWizardSteps.js dynamically.
 * 3. src/styles/landingAuthModal.css declares @source for landingCreateWizardSteps.js.
 * 4. src/main.js defers bootstrapCloudServices() on unauthenticated cold loads
 *    until landing_auth resolves while keeping OAuth redirect loads immediate.
 * 5. Auth actions (Google, Email, Password Reset, Verification Resend/Refresh)
 *    load firebaseAuth dynamically and surface inline errors on failure.
 * 6. Built dist/assets/LandingAuthModal-*.js (when present) has zero transitive
 *    static imports to deferred auth, audio, voice, or wizard chunks.
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

function collectStaticImportSpecifiers(source) {
  const stripped = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  const specs = [];
  const re = /\b(?:import|export)\s+(?:type\s+)?(?:[\w$*]+(?:\s+as\s+[\w$]+)?|\{[^}]*\})(?:\s*,\s*(?:[\w$*]+(?:\s+as\s+[\w$]+)?|\{[^}]*\}))?\s+from\s*['"]([^'"]+)['"]/g;
  let match;
  while ((match = re.exec(stripped)) !== null) {
    specs.push(match[1]);
  }
  const sideEffectRe = /(?:^|[;\n])\s*import\s*['"]([^'"]+)['"]/gm;
  while ((match = sideEffectRe.exec(stripped)) !== null) {
    specs.push(match[1]);
  }
  return specs;
}

console.log('\n🚀 --- Running LandingAuthModal Decoupling Verification Suite --- 🚀\n');

const landingModalSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/LandingAuthModal.js'), 'utf8');
const parentAuthPanelSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/parentAuthPanel.js'), 'utf8');
const landingCssSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/styles/landingAuthModal.css'), 'utf8');
const mainSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/main.js'), 'utf8');

await test('1. LandingAuthModal.js has no static imports of deferred auth, audio, voice, or wizard modules', () => {
  const specs = collectStaticImportSpecifiers(landingModalSrc);
  const forbidden = [
    'firebaseAuthService.js',
    'sfx.js',
    'voiceService.js',
    'petsData.js',
    'HeroPersonalizationPanel.js',
    'heroPersonalizationPresets.js',
    'landingCreateWizardSteps.js'
  ];
  for (const banned of forbidden) {
    const found = specs.find((s) => s.endsWith(banned));
    assert.equal(found, undefined, `LandingAuthModal.js must not statically import ${banned} (found ${found})`);
  }
  assert.ok(specs.some((s) => s.endsWith('soundFacade.js')), 'LandingAuthModal.js must import soundFacade.js');
  assert.ok(specs.some((s) => s.endsWith('voiceFacade.js')), 'LandingAuthModal.js must import voiceFacade.js');
  assert.ok(
    landingModalSrc.includes("import('./landingCreateWizardSteps.js')"),
    'LandingAuthModal.js must dynamically import landingCreateWizardSteps.js'
  );
});

await test('2. parentAuthPanel.js uses soundFacade.js and loads firebaseAuthService.js dynamically', () => {
  const specs = collectStaticImportSpecifiers(parentAuthPanelSrc);
  for (const banned of ['firebaseAuthService.js', 'sfx.js', 'voiceService.js']) {
    const found = specs.find((s) => s.endsWith(banned));
    assert.equal(found, undefined, `parentAuthPanel.js must not statically import ${banned} (found ${found})`);
  }
  assert.ok(specs.some((s) => s.endsWith('soundFacade.js')), 'parentAuthPanel.js must import soundFacade.js');
  assert.ok(
    parentAuthPanelSrc.includes("import('../services/firebaseAuthService.js')"),
    'parentAuthPanel.js must dynamically import firebaseAuthService.js'
  );
});

await test('3. landingAuthModal.css declares @source for landingCreateWizardSteps.js and modal modules', () => {
  for (const required of [
    "../components/LandingAuthModal.js",
    "../components/landingCreateWizardSteps.js",
    "../components/HeroPersonalizationPanel.js",
    "../components/parentAuthPanel.js"
  ]) {
    assert.ok(
      landingCssSrc.includes(`@source '${required}'`) || landingCssSrc.includes(`@source "${required}"`),
      `src/styles/landingAuthModal.css must declare @source for ${required}`
    );
  }
});

await test('4. src/main.js defers bootstrapCloudServices() on unauthenticated cold loads unless OAuth redirect is pending', () => {
  assert.ok(
    mainSrc.includes('deferCloudBootstrapForLandingAuth'),
    'src/main.js must compute deferCloudBootstrapForLandingAuth'
  );
  assert.ok(
    mainSrc.includes('!isOAuthRedirectPending()'),
    'src/main.js must keep bootstrapCloudServices() immediate when isOAuthRedirectPending() is true'
  );
  assert.ok(
    mainSrc.includes('scheduleCloudBootstrap()'),
    'src/main.js must schedule bootstrapCloudServices() after landing_auth resolves'
  );
});

await test('5. Dynamic auth handlers invoke firebaseAuth on demand and surface inline errors', async () => {
  const { store } = await import('../src/state/store.js');
  const { firebaseAuth } = await import('../src/services/firebaseAuthService.js');
  const { loadFirebaseAuth } = await import('../src/components/parentAuthPanel.js');
  const {
    renderLandingAuthModal,
    attachLandingAuthModalListeners,
    setLandingAuthUiState,
    preloadCreateHouseholdWizard
  } = await import('../src/components/LandingAuthModal.js');

  const loaded = await loadFirebaseAuth();
  assert.strictEqual(loaded, firebaseAuth, 'loadFirebaseAuth() resolves to the firebaseAuth singleton');

  // Verify Google sign-in error surfaces inline
  const origGoogle = firebaseAuth.signInWithGoogle;
  const origReset = firebaseAuth.sendPasswordReset;
  const origResend = firebaseAuth.resendVerificationEmail;
  try {
    firebaseAuth.signInWithGoogle = async () => {
      throw new Error('Offline test error');
    };
    store.state.isAuthenticated = false;
    store.state.isHouseholdConfigured = false;
    store.state.householdSetupStep = 'auth';
    setLandingAuthUiState({ activeAuthTab: 'google', authErrorMessage: '', authSuccessMessage: '' });

    document.body.setMockHtml(renderLandingAuthModal());
    attachLandingAuthModalListeners();
    document.getElementById('auth-google-signin-btn').click();
    await new Promise((r) => setTimeout(r, 10));

    const errHtml = renderLandingAuthModal();
    assert.ok(errHtml.includes('id="auth-error-banner"'), 'Google auth failure renders inline error banner');
    document.body.setMockHtml(errHtml);
    attachLandingAuthModalListeners();
    assert.equal(
      document.querySelector('[data-auth-error-message]')?.textContent,
      'Offline test error',
      'Inline error banner displays error message'
    );

    // Verify password reset calls firebaseAuth.sendPasswordReset dynamically
    let resetEmailArg = null;
    firebaseAuth.sendPasswordReset = async (email) => {
      resetEmailArg = email;
    };
    setLandingAuthUiState({ activeAuthTab: 'email', emailAuthMode: 'reset', draftEmail: 'parent@example.com', authErrorMessage: '', authSuccessMessage: '' });
    document.body.setMockHtml(renderLandingAuthModal());
    attachLandingAuthModalListeners();
    const emailInput = document.getElementById('auth-email-input');
    emailInput.value = 'parent@example.com';
    document.getElementById('auth-email-form').dispatchEvent({ type: 'submit', preventDefault: () => {} });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(resetEmailArg, 'parent@example.com', 'Password reset invokes firebaseAuth.sendPasswordReset dynamically');

    // Verify resend verification email calls firebaseAuth.resendVerificationEmail dynamically
    let resendCalled = false;
    firebaseAuth.resendVerificationEmail = async () => {
      resendCalled = true;
      return { alreadyVerified: false, email: 'parent@example.com' };
    };
    store.state.isAuthenticated = true;
    store.state.isHouseholdConfigured = false;
    store.state.householdSetupStep = 'choice';
    store.state.household.parentUser = {
      uid: 'p1',
      email: 'parent@example.com',
      displayName: 'Alex',
      emailVerified: false,
      isAnonymous: false
    };
    document.body.setMockHtml(renderLandingAuthModal());
    attachLandingAuthModalListeners();
    document.getElementById('choice-resend-verification-btn').click();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(resendCalled, true, 'Resend button invokes firebaseAuth.resendVerificationEmail dynamically');

    // Verify preloadCreateHouseholdWizard resolves cleanly
    const wizardMod = await preloadCreateHouseholdWizard();
    assert.equal(typeof wizardMod?.renderCreateWizardStep2, 'function', 'preloadCreateHouseholdWizard loads Step 2 renderer');
    assert.equal(typeof wizardMod?.renderCreateWizardStep3, 'function', 'preloadCreateHouseholdWizard loads Step 3 renderer');
  } finally {
    firebaseAuth.signInWithGoogle = origGoogle;
    firebaseAuth.sendPasswordReset = origReset;
    firebaseAuth.resendVerificationEmail = origResend;
  }
});

await test('6. Built LandingAuthModal chunk has zero static imports to deferred auth, audio, voice, or wizard chunks', () => {
  const distAssets = path.join(REPO_ROOT, 'dist', 'assets');
  if (!fs.existsSync(distAssets)) {
    console.log('     (skipped: dist/assets not built yet)');
    return;
  }
  const files = fs.readdirSync(distAssets);
  const entry = files.find((f) => /^index-[^/]+\.js$/.test(f));
  const modal = files.find((f) => /^LandingAuthModal-[^/]+\.js$/.test(f));
  assert.ok(entry && modal, 'dist/assets contains both index-*.js and LandingAuthModal-*.js');

  const walk = (start, skip = new Set()) => {
    const visited = new Set();
    const queue = [start];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (visited.has(cur) || skip.has(cur)) continue;
      visited.add(cur);
      const code = fs.readFileSync(path.join(distAssets, cur), 'utf8');
      for (const m of code.matchAll(/(?:import|export)\s*(?:[^;"']*from\s*)?["']\.\/([^"']+\.js)["']/g)) {
        if (!visited.has(m[1]) && !skip.has(m[1])) queue.push(m[1]);
      }
    }
    return visited;
  };

  const entryClosure = walk(entry);
  const modalNonEntryClosure = [...walk(modal, entryClosure)];
  const forbiddenChunkPrefixes = [
    'firebase-firestore',
    'firebase-auth',
    'firebaseAuthService',
    'sfx-',
    'voiceService',
    'petsData',
    'HeroPersonalizationPanel',
    'heroPersonalizationPresets',
    'landingCreateWizardSteps'
  ];

  for (const chunk of modalNonEntryClosure) {
    for (const prefix of forbiddenChunkPrefixes) {
      assert.ok(
        !chunk.startsWith(prefix),
        `Built LandingAuthModal static closure must not include deferred chunk ${chunk}`
      );
    }
  }
});

console.log(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
process.exit(0);
