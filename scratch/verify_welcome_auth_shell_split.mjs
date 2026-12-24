/**
 * Regression test: Welcome Auth Shell Split & Lazy Post-Login Onboarding
 *
 * Verifies:
 * 1. src/components/welcomeAuthShell.js has zero static references to post-login
 *    onboarding or heavy runtime dependencies (installPrompt, analyticsService,
 *    heroPersonalization, landingCreateWizardSteps, HeroPersonalizationPanel,
 *    firebaseAuthService).
 * 2. Built dist/index.html entry & modulepreload chunks do not include
 *    LandingAuthModal or any of the deferred post-login onboarding modules.
 * 3. src/main.js renders the welcome auth shell synchronously for
 *    onboardingStep === 'auth' without requesting the lazy `landing_auth` chunk,
 *    gates landingAuthModal.css prefetch on non-'auth' steps, and only requests
 *    `landing_auth` for post-login onboarding steps (choice, create, join, handoff).
 * 4. Shared state (draftEmail, auth errors, tab mode) and Escape-key handling
 *    work seamlessly between welcomeAuthShell.js and LandingAuthModal.js.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEntryAssetsFromHtml } from '../scripts/check-bundle-budgets.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(rootDir, relPath), 'utf8');
}

const FORBIDDEN_WELCOME_SHELL_MODULES = [
  'installPrompt',
  'analyticsService',
  'heroPersonalization',
  'landingCreateWizardSteps',
  'HeroPersonalizationPanel',
  'firebaseAuthService'
];

console.log('🧪 Running Welcome Auth Shell Split & Lazy Onboarding Verification...');

// 1. Static hygiene of src/components/welcomeAuthShell.js
const welcomeShellSrc = readRepoFile('src/components/welcomeAuthShell.js');
for (const mod of FORBIDDEN_WELCOME_SHELL_MODULES) {
  assert.ok(
    !welcomeShellSrc.includes(mod),
    `welcomeAuthShell.js must not reference ${mod}`
  );
}
assert.ok(
  welcomeShellSrc.includes("from '../services/analyticsLazy.js'"),
  'welcomeAuthShell.js must use analyticsLazy.js for deferred telemetry'
);
assert.ok(
  welcomeShellSrc.includes("from './parentAuthPanel.js'"),
  'welcomeAuthShell.js must reuse parentAuthPanel.js'
);
assert.ok(
  welcomeShellSrc.includes('id="landing-auth-modal-root"'),
  'welcomeAuthShell.js must preserve #landing-auth-modal-root DOM ID'
);
assert.ok(
  welcomeShellSrc.includes('id="auth-error-banner" role="alert"'),
  'welcomeAuthShell.js must preserve #auth-error-banner role="alert"'
);
console.log('  ✅ 1. welcomeAuthShell.js has zero static references to post-login onboarding or Firebase Auth');

// 2. Verify src/main.js renders welcome shell synchronously for step === 'auth'
const mainSrc = readRepoFile('src/main.js');
assert.ok(
  mainSrc.includes("from './components/welcomeAuthShell.js'"),
  'src/main.js must statically import welcomeAuthShell.js'
);
assert.ok(
  mainSrc.includes("if (onboardingStep === 'auth')"),
  'src/main.js must branch on onboardingStep === "auth" to render synchronously'
);
const authBranchStart = mainSrc.indexOf("if (onboardingStep === 'auth')");
const authBranchEnd = mainSrc.indexOf("const landingAuth = loadedModal('landing_auth');", authBranchStart);
assert.ok(authBranchStart > 0 && authBranchEnd > authBranchStart, 'Could not locate auth branch in src/main.js');
const authBranchBody = mainSrc.slice(authBranchStart, authBranchEnd);
assert.ok(
  authBranchBody.includes('renderWelcomeAuthShell()'),
  'auth branch must render renderWelcomeAuthShell() synchronously'
);
assert.ok(
  authBranchBody.includes('attachWelcomeAuthShellListeners()'),
  'auth branch must attach welcome shell listeners synchronously'
);
assert.ok(
  authBranchBody.includes("noteModalNotNeeded('landing_auth')"),
  'auth branch must call noteModalNotNeeded("landing_auth")'
);
assert.ok(
  !authBranchBody.includes("requestModal('landing_auth'"),
  'auth branch must NOT call requestModal("landing_auth") for unauthenticated auth step'
);
assert.ok(
  mainSrc.includes('const needsPostLoginOnboardingAtBoot =') &&
  mainSrc.includes("startupOnboardingStep !== 'auth'"),
  'src/main.js must gate landingAuthModal.css boot prefetch on post-login onboarding steps'
);
assert.ok(
  mainSrc.includes('handleWelcomeAuthEscape()'),
  'src/main.js Escape handler must fall back to handleWelcomeAuthEscape()'
);
console.log('  ✅ 2. src/main.js renders auth step synchronously without requesting landing_auth');

// 3. Built dist/ verification (if dist/index.html is present)
const distIndexPath = path.join(rootDir, 'dist', 'index.html');
if (fs.existsSync(distIndexPath)) {
  const indexHtml = fs.readFileSync(distIndexPath, 'utf8');
  assert.ok(
    !indexHtml.includes('LandingAuthModal'),
    'dist/index.html must not statically reference or preload LandingAuthModal'
  );
  assert.ok(
    !indexHtml.includes('landingAuthModal'),
    'dist/index.html must not statically link landingAuthModal CSS'
  );

  const assetRefs = parseEntryAssetsFromHtml(indexHtml).filter((asset) => asset.endsWith('.js'));
  assert.ok(assetRefs.length > 0, 'dist/index.html should reference at least one entry/modulepreload JS asset');

  const FORBIDDEN_CRITICAL_MARKERS = [
    'notifyListener',
    'HERO_ARCHETYPES',
    'HERO_COMPANION_OPTIONS',
    'renderHeroPersonalizationPanel',
    'attachHeroPersonalizationListeners',
    'landing-create-step-'
  ];

  for (const ref of assetRefs) {
    assert.ok(
      !/LandingAuthModal|HeroPersonalizationPanel|installPrompt|landingCreateWizardSteps/.test(ref),
      `Critical-path asset ${ref} must not be a deferred onboarding chunk`
    );
    const chunkPath = path.join(rootDir, 'dist', ref);
    const chunkCode = fs.readFileSync(chunkPath, 'utf8');
    for (const marker of FORBIDDEN_CRITICAL_MARKERS) {
      assert.ok(
        !chunkCode.includes(marker),
        `Critical-path chunk ${ref} must not contain deferred onboarding marker "${marker}"`
      );
    }
  }

  const distAssetsDir = path.join(rootDir, 'dist', 'assets');
  const assetFiles = fs.readdirSync(distAssetsDir);
  assert.ok(
    assetFiles.some(f => /^LandingAuthModal-.*\.js$/.test(f)),
    'dist/assets must emit a separate lazy LandingAuthModal-*.js chunk'
  );
  console.log(`  ✅ 3. Built dist/ verified (${assetRefs.length} critical-path JS chunks clean; LandingAuthModal is lazy)`);
} else {
  console.log('  ⏭️ 3. dist/index.html not built yet; skipping built-bundle assertion');
}

// 4. Runtime verification: synchronous welcome shell render, shared state, and Escape handling
const { store } = await import('../src/state/store.js');
const {
  renderWelcomeAuthShell,
  getEffectiveOnboardingStep,
  getWelcomeAuthUiState,
  setWelcomeAuthUiState,
  handleWelcomeAuthEscape
} = await import('../src/components/welcomeAuthShell.js');
const {
  renderLandingAuthModal,
  handleLandingAuthEscape
} = await import('../src/components/LandingAuthModal.js');

const state = store.getState();
state.isAuthenticated = false;
state.isHouseholdConfigured = false;
state.isPreviewMode = false;
state.householdSetupStep = 'auth';

assert.equal(getEffectiveOnboardingStep(state), 'auth');

const shellHtml = renderWelcomeAuthShell();
assert.ok(shellHtml.includes('id="landing-auth-modal-root"'), 'welcome shell renders modal root');
assert.ok(shellHtml.includes('id="auth-google-signin-btn"'), 'welcome shell renders Google sign-in button');
assert.ok(shellHtml.includes('id="auth-enter-code-direct-btn"'), 'welcome shell renders direct sync code button');
assert.ok(shellHtml.includes('id="auth-try-preview-btn"'), 'welcome shell renders interactive guest preview button');
assert.ok(shellHtml.includes('id="landing-auth-modal-title"'), 'welcome shell renders modal title');

// Shared UI state handoff between welcomeAuthShell and LandingAuthModal
setWelcomeAuthUiState({
  draftEmail: 'parent@example.com',
  activeAuthTab: 'email',
  authErrorMessage: 'Test auth failure'
});
const uiState = getWelcomeAuthUiState();
assert.equal(uiState.draftEmail, 'parent@example.com');
assert.equal(uiState.activeAuthTab, 'email');
assert.equal(uiState.authErrorMessage, 'Test auth failure');

const delegatedHtml = renderLandingAuthModal();
assert.ok(
  delegatedHtml.includes('id="auth-error-banner" role="alert"'),
  'LandingAuthModal delegates auth step to welcomeAuthShell with shared error banner'
);

// Reset UI state
setWelcomeAuthUiState({
  draftEmail: '',
  activeAuthTab: 'google',
  authErrorMessage: null
});

// Escape key behavior on join step returns to auth when unauthenticated
state.householdSetupStep = 'join';
assert.equal(handleWelcomeAuthEscape(), true, 'handleWelcomeAuthEscape handles Escape on join step');
assert.equal(store.getState().householdSetupStep, 'auth', 'Escape from join returns unauthenticated user to auth');

// Escape key behavior on auth step is a no-op
assert.equal(handleWelcomeAuthEscape(), false, 'handleWelcomeAuthEscape returns false on auth step');
assert.equal(handleLandingAuthEscape(), false, 'handleLandingAuthEscape returns false on auth step');

console.log('  ✅ 4. Runtime welcome shell render, shared UI state handoff, and Escape handling verified');
console.log('\n🎉 All Welcome Auth Shell Split & Lazy Onboarding checks passed!');
process.exit(0);
