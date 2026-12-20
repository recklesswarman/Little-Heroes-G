import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  modalDialogAttrs,
  syncModalDialogA11y,
  resetModalDialogA11yForTests
} from '../src/utils/modalDialogA11y.js';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

console.log('🧪 Verifying shared ARIA dialog controller and all 9 modal components...');

// 1. Verify modalDialogAttrs output
const attrs = modalDialogAttrs('test-modal', 'test-title');
assert.ok(attrs.includes('role="dialog"'), 'modalDialogAttrs must include role="dialog"');
assert.ok(attrs.includes('aria-modal="true"'), 'modalDialogAttrs must include aria-modal="true"');
assert.ok(attrs.includes('aria-labelledby="test-title"'), 'modalDialogAttrs must include aria-labelledby');
assert.ok(attrs.includes('data-modal-id="test-modal"'), 'modalDialogAttrs must include data-modal-id');
assert.ok(attrs.includes('tabindex="-1"'), 'modalDialogAttrs must include tabindex="-1"');

// 2. Verify all 9 modal components use modalDialogAttrs and have matching heading IDs
const modalSpecs = [
  { file: 'src/components/LandingAuthModal.js', modalId: 'landing-auth', titleId: 'landing-auth-modal-title' },
  { file: 'src/components/RewardModal.js', modalId: 'reward', titleId: 'reward-modal-title' },
  { file: 'src/components/FeedbackNoticeModal.js', modalId: 'feedback-notice', titleId: 'feedback-notice-title' },
  { file: 'src/components/ParentLockModal.js', modalId: 'parent-lock', titleId: 'parent-lock-modal-title' },
  { file: 'src/components/HouseholdLinkModal.js', modalId: 'household-link', titleId: 'household-link-modal-title' },
  { file: 'src/components/PetSelectionModal.js', modalId: 'pet-selection', titleId: 'pet-selection-modal-title' },
  { file: 'src/components/PetLockerModal.js', modalId: 'pet-locker', titleId: 'pet-locker-modal-title' },
  { file: 'src/components/MysterySurpriseModal.js', modalId: 'mystery-surprise', titleId: 'mystery-surprise-modal-title' },
  { file: 'src/components/GiftCrateModal.js', modalId: 'gift-crate', titleId: 'gift-crate-modal-title' },
  { file: 'src/components/ChorePhotoProofModal.js', modalId: 'chore-photo-proof', titleId: 'chore-photo-modal-title' }
];

for (const spec of modalSpecs) {
  const src = read(spec.file);
  assert.ok(
    src.includes(`modalDialogAttrs('${spec.modalId}', '${spec.titleId}')`),
    `${spec.file} must apply modalDialogAttrs('${spec.modalId}', '${spec.titleId}')`
  );
  assert.ok(
    src.includes(`id="${spec.titleId}"`),
    `${spec.file} must render heading with id="${spec.titleId}"`
  );
}

// 3. Verify all 6 icon-only close buttons have explicit aria-label
const closeButtonChecks = [
  { file: 'src/components/ParentLockModal.js', id: 'parent-modal-close' },
  { file: 'src/components/HouseholdLinkModal.js', id: 'household-modal-close' },
  { file: 'src/components/PetSelectionModal.js', id: 'pet-selection-close-btn' },
  { file: 'src/components/PetLockerModal.js', id: 'pet-locker-close-btn' },
  { file: 'src/components/GiftCrateModal.js', id: 'gift-crate-close-btn' },
  { file: 'src/components/ChorePhotoProofModal.js', id: 'chore-modal-close-btn' }
];

for (const check of closeButtonChecks) {
  const src = read(check.file);
  const rawButtonRegex = new RegExp(`<button[^>]*id="${check.id}"[^>]*aria-label="[^"]+"`, 's');
  const iconButtonCall = src.match(new RegExp(`renderIconButton\\(\\{[^}]*id:\\s*['"]${check.id}['"][^}]*\\}\\)`, 's'));
  const hasIconButtonLabel = Boolean(iconButtonCall && /label:\s*['"][^'"]+['"]/.test(iconButtonCall[0]));
  assert.ok(
    rawButtonRegex.test(src) || hasIconButtonLabel,
    `${check.file}: #${check.id} must have a non-empty aria-label`
  );
}

// 4. Verify MysterySurpriseModal uses native <button type="button" id="mystery-tap-target">
const mysterySrc = read('src/components/MysterySurpriseModal.js');
assert.ok(
  /<button[\s\S]*?type="button"[\s\S]*?id="mystery-tap-target"/.test(mysterySrc),
  'MysterySurpriseModal #mystery-tap-target must be a native <button type="button">'
);
assert.ok(
  mysterySrc.includes("target.addEventListener('click'"),
  'MysterySurpriseModal #mystery-tap-target must bind click listener for keyboard + pointer activation'
);

// 5. Verify ChorePhotoProofModal file inputs are sr-only (keyboard-operable) and lifecycle is synced
const choreSrc = read('src/components/ChorePhotoProofModal.js');
const primerCardSrc = read('src/components/PermissionPrimerCard.js');
assert.ok(
  choreSrc.includes("fileInputId: 'chore-file-input-fallback'") &&
    primerCardSrc.includes('accept="${accept}" class="sr-only"'),
  'ChorePhotoProofModal #chore-file-input-fallback via PermissionPrimerCard must use sr-only instead of hidden'
);
assert.ok(
  choreSrc.includes('id="chore-file-input"') && choreSrc.includes('class="sr-only"'),
  'ChorePhotoProofModal #chore-file-input must use sr-only instead of hidden'
);
assert.ok(
  choreSrc.includes('syncModalDialogA11y'),
  'ChorePhotoProofModal must call syncModalDialogA11y on open/close'
);
assert.ok(
  choreSrc.includes("registerModalDismissHandler('chore-photo-proof'"),
  'ChorePhotoProofModal must register its Escape dismiss handler'
);

// 6. Verify HouseholdLinkModal listens to close-household-modal
const householdSrc = read('src/components/HouseholdLinkModal.js');
assert.ok(
  householdSrc.includes("window.addEventListener('close-household-modal'"),
  'HouseholdLinkModal must handle close-household-modal event'
);

// 7. Verify main.js integrates captureFocusBeforeRender, syncModalDialogA11y, and initModalDialogA11y
const mainSrc = read('src/main.js');
assert.ok(mainSrc.includes('captureFocusBeforeRender(app)'), 'main.js must capture focus before innerHTML replace');
assert.ok(mainSrc.includes('syncModalDialogA11y({ appRoot: app, beforeRenderFocus })'), 'main.js must call syncModalDialogA11y after render');
assert.ok(mainSrc.includes('initModalDialogA11y()'), 'main.js must initialize modalDialogA11y');
for (const id of [
  'landing-auth',
  'reward',
  'feedback-notice',
  'parent-lock',
  'household-link',
  'pet-selection',
  'pet-locker',
  'mystery-surprise',
  'gift-crate'
]) {
  assert.ok(
    mainSrc.includes(`registerModalDismissHandler('${id}'`),
    `main.js must register Escape dismiss handler for ${id}`
  );
}

// 8. The shared announcer's live regions (#417) stay exposed while a body-mounted dialog is open
const controllerSrc = read('src/utils/modalDialogA11y.js');
assert.ok(
  /LIVE_REGION_IDS\.has\(child\.id\)\) return;/.test(controllerSrc),
  'Body-mounted dialogs must not make the shared live regions inert or aria-hidden'
);

// 9. The onboarding wizard is a managed dialog with no Escape handler (it is a mandatory gate)
const wizardSrc = read('src/components/OnboardingWizardModal.js');
assert.ok(
  wizardSrc.includes("modalDialogAttrs('onboarding-wizard', 'onboarding-modal-headline')"),
  'OnboardingWizardModal must use modalDialogAttrs'
);
assert.ok(!mainSrc.includes("registerModalDismissHandler('onboarding-wizard'"), 'The onboarding wizard must not close on Escape');

// 10. Arcade games are managed dialogs; focus lands on the dialog (Space is a game key), Escape acts like Exit
const arcadeSrc = read('src/arcade/ArcadeModal.js');
assert.ok(arcadeSrc.includes("root.setAttribute('data-modal-id', 'arcade')"), 'ArcadeModal must register as a managed dialog');
assert.ok(arcadeSrc.includes("root.setAttribute('data-modal-initial-focus', 'dialog')"), 'ArcadeModal must take initial focus on the dialog itself');
assert.ok(arcadeSrc.includes("registerModalDismissHandler('arcade'"), 'ArcadeModal must handle Escape');
assert.ok(controllerSrc.includes("'data-modal-initial-focus') === 'dialog'"), 'Controller must honour data-modal-initial-focus="dialog"');

// 11. Closing a modal whose opener disappeared focuses <main> with preventScroll: true
const origDocument = globalThis.document;
try {
  const focusCalls = [];
  let dialogOpen = true;
  let openerConnected = true;

  const makeEl = (tag, attrs = {}) => {
    const attrMap = new Map(Object.entries(attrs));
    return {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      style: {},
      children: [],
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      setAttribute(k, v) { attrMap.set(k, String(v)); },
      hasAttribute(k) { return attrMap.has(k); },
      removeAttribute(k) { attrMap.delete(k); },
      contains(target) { return target === this; },
      querySelectorAll() { return []; },
      focus(opts) {
        focusCalls.push({ tag, opts });
        globalThis.document.activeElement = this;
      }
    };
  };

  const mainEl = makeEl('main', { id: 'main-content' });
  const openerEl = makeEl('button', { id: 'onboarding-opener' });
  const dialogEl = makeEl('div', { role: 'dialog', 'data-modal-id': 'onboarding-wizard' });
  const appRoot = makeEl('div', { id: 'app' });

  globalThis.document = {
    body: makeEl('body'),
    documentElement: makeEl('html'),
    activeElement: openerEl,
    getElementById(id) { return id === 'app' ? appRoot : null; },
    contains(target) {
      if (target === openerEl) return openerConnected;
      return target === mainEl || target === dialogEl || target === appRoot;
    },
    querySelector(sel) {
      if (sel === 'main') return mainEl;
      if (sel === '#onboarding-opener') return openerConnected ? openerEl : null;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '[role="dialog"][data-modal-id]') return dialogOpen ? [dialogEl] : [];
      return [];
    }
  };

  resetModalDialogA11yForTests();
  // Open modal with opener descriptor
  syncModalDialogA11y({
    appRoot,
    beforeRenderFocus: { element: openerEl, selector: '#onboarding-opener', modalId: null }
  });
  focusCalls.length = 0;

  // Simulate onboarding completion where opener disappears and modal closes
  openerConnected = false;
  dialogOpen = false;
  syncModalDialogA11y({ appRoot });

  assert.equal(mainEl.getAttribute('tabindex'), '-1', 'fallback <main> gets tabindex="-1" when missing');
  assert.equal(globalThis.document.activeElement, mainEl, 'focus moves to <main> when opener disappears');
  assert.deepEqual(
    focusCalls,
    [{ tag: 'main', opts: { preventScroll: true } }],
    'restoreFocusToOpener must focus <main> with { preventScroll: true }'
  );
  resetModalDialogA11yForTests();
} finally {
  if (origDocument === undefined) {
    delete globalThis.document;
  } else {
    globalThis.document = origDocument;
  }
}

console.log('✅ All 10 modal components and shared ARIA dialog controller passed static & contract checks!');
