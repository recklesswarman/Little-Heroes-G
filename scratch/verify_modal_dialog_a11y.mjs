import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  modalDialogAttrs,
  syncModalDialogA11y,
  getActiveModalStack,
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

// 11. Verify all 18 in-view modals across 7 views use modalDialogAttrs, matching heading IDs, and registerModalDismissHandler
const inViewModalSpecs = [
  // ParentPortalView (6 modals across 7 branches)
  { file: 'src/views/ParentPortalView.js', modalId: 'admin-proof-zoom', titleId: 'admin-proof-zoom-title', expectedCount: 1 },
  { file: 'src/views/ParentPortalView.js', modalId: 'add-parent', titleId: 'add-parent-modal-title', expectedCount: 2 },
  { file: 'src/views/ParentPortalView.js', modalId: 'add-kid', titleId: 'add-kid-modal-title', expectedCount: 1 },
  { file: 'src/views/ParentPortalView.js', modalId: 'edit-kid', titleId: 'edit-kid-modal-title', expectedCount: 1 },
  { file: 'src/views/ParentPortalView.js', modalId: 'delete-kid', titleId: 'delete-kid-modal-title', expectedCount: 1 },
  { file: 'src/views/ParentPortalView.js', modalId: 'new-household', titleId: 'new-household-modal-title', expectedCount: 1 },
  // HeroHQView (4 modals)
  { file: 'src/views/HeroHQView.js', modalId: 'hq-redecorate', titleId: 'hq-redecorate-title', expectedCount: 1 },
  { file: 'src/views/HeroHQView.js', modalId: 'hq-all-trophies', titleId: 'hq-all-trophies-title', expectedCount: 1 },
  { file: 'src/views/HeroHQView.js', modalId: 'hq-trophy', titleId: 'hq-trophy-modal-title', expectedCount: 1 },
  { file: 'src/views/HeroHQView.js', modalId: 'hq-weapon', titleId: 'hq-weapon-modal-title', expectedCount: 1 },
  // WorldAdventureMapView (2 modals)
  { file: 'src/views/WorldAdventureMapView.js', modalId: 'world-landmark', titleId: 'landmark-modal-title', expectedCount: 1 },
  { file: 'src/views/WorldAdventureMapView.js', modalId: 'world-waypoint', titleId: 'waypoint-modal-title', expectedCount: 1 },
  // BattleView (3 modals)
  { file: 'src/views/BattleView.js', modalId: 'battle-preflight', titleId: 'battle-preflight-title', expectedCount: 1, titleAttr: "titleId: 'battle-preflight-title'" },
  { file: 'src/views/BattleView.js', modalId: 'colosseum-victory', titleId: 'colosseum-victory-title', expectedCount: 1 },
  { file: 'src/views/BattleView.js', modalId: 'colosseum-defeat', titleId: 'colosseum-defeat-title', expectedCount: 1 },
  // ShopView (1 modal)
  { file: 'src/views/ShopView.js', modalId: 'shop-inspect', titleId: 'shop-inspect-modal-title', expectedCount: 1 },
  // PetSanctuaryView (1 modal/drawer)
  { file: 'src/views/PetSanctuaryView.js', modalId: 'sanctuary-drawer', titleId: 'sanctuary-drawer-title', expectedCount: 1 },
  // ParentStudioView (1 modal)
  { file: 'src/views/ParentStudioView.js', modalId: 'studio-child-preview', titleId: 'studio-child-preview-title', expectedCount: 1 }
];

for (const spec of inViewModalSpecs) {
  const src = read(spec.file);
  const needle = `modalDialogAttrs('${spec.modalId}', '${spec.titleId}')`;
  const count = src.split(needle).length - 1;
  assert.equal(
    count,
    spec.expectedCount,
    `${spec.file} must apply ${needle} ${spec.expectedCount} time(s) (found ${count})`
  );
  const titleNeedle = spec.titleAttr || `id="${spec.titleId}"`;
  assert.ok(
    src.includes(titleNeedle),
    `${spec.file} must render heading with ${titleNeedle}`
  );
  assert.ok(
    src.includes(`registerModalDismissHandler('${spec.modalId}'`),
    `${spec.file} must register Escape dismiss handler for ${spec.modalId}`
  );
}

// 12. Verify WorldAdventureMapView icon-only close buttons have explicit aria-label
const worldMapSrc = read('src/views/WorldAdventureMapView.js');
assert.ok(
  /<button[^>]*id="close-landmark-modal-btn"[^>]*aria-label="[^"]+"/.test(worldMapSrc),
  'WorldAdventureMapView #close-landmark-modal-btn must have an explicit aria-label'
);
assert.ok(
  /<button[^>]*id="close-waypoint-modal-btn"[^>]*aria-label="[^"]+"/.test(worldMapSrc),
  'WorldAdventureMapView #close-waypoint-modal-btn must have an explicit aria-label'
);

// 13. Verify PetSanctuaryView keeps desktop docked wardrobe as non-modal region
const sanctuarySrc = read('src/views/PetSanctuaryView.js');
assert.ok(
  sanctuarySrc.includes('role="region" aria-labelledby="sanctuary-drawer-title"'),
  'PetSanctuaryView must render docked desktop wardrobe as a non-modal region'
);

// 14. Verify InteractiveCelebrationOverlay integrates with modalDialogA11y and preserves Space star-popping
const celebrationSrc = read('src/components/InteractiveCelebrationOverlay.js');
assert.ok(celebrationSrc.includes('initModalDialogA11y()'), 'InteractiveCelebrationOverlay must call initModalDialogA11y()');
assert.ok(celebrationSrc.includes('captureOpenerForExternalModal()'), 'InteractiveCelebrationOverlay must call captureOpenerForExternalModal()');
assert.ok(
  celebrationSrc.includes("modalDialogAttrs('interactive-celebration', 'interactive-celebration-title')"),
  'InteractiveCelebrationOverlay must apply modalDialogAttrs'
);
assert.ok(
  celebrationSrc.includes('id="interactive-celebration-title"'),
  'InteractiveCelebrationOverlay must render heading with id="interactive-celebration-title"'
);
assert.ok(
  celebrationSrc.includes('data-modal-initial-focus="dialog"'),
  'InteractiveCelebrationOverlay must use data-modal-initial-focus="dialog" so Space pops stars'
);
assert.ok(
  celebrationSrc.includes("registerModalDismissHandler('interactive-celebration'"),
  'InteractiveCelebrationOverlay must register Escape dismiss handler'
);
assert.ok(
  celebrationSrc.includes('syncModalDialogA11y({ externalOpener: opener })') &&
    celebrationSrc.includes('syncModalDialogA11y();'),
  'InteractiveCelebrationOverlay must call syncModalDialogA11y on open and close'
);

// 15. Verify TopHeader #shell-sync-status-popover links heading via aria-labelledby, moves focus, handles Escape, and restores focus
const headerSrc = read('src/components/TopHeader.js');
assert.ok(
  headerSrc.includes('aria-labelledby="shell-sync-status-popover-title"') &&
    headerSrc.includes('id="shell-sync-status-popover-title"'),
  'TopHeader #shell-sync-status-popover must link its heading via aria-labelledby'
);
assert.ok(
  headerSrc.includes("event?.key !== 'Escape'") && headerSrc.includes('closeSyncStatusPopover({ restoreFocus: true })'),
  'TopHeader #shell-sync-status-popover must dismiss on Escape and restore focus'
);
assert.ok(
  headerSrc.includes("document.getElementById('header-sync-status-pill')?.focus?.()"),
  'TopHeader must restore focus to #header-sync-status-pill when sync popover closes'
);

// 16. Runtime DOM behavior: ancestor-chain inert isolation inside <main> and hidden-dialog filtering
{
  const { LIVE_REGION_POLITE_ID, LIVE_REGION_ASSERTIVE_ID } = await import('../src/utils/liveAnnouncer.js');

  class MiniEl {
    constructor(tagName, attrs = {}) {
      this.nodeType = 1;
      this.tagName = tagName.toUpperCase();
      this.attrs = new Map();
      this.children = [];
      this.parentElement = null;
      this.style = {};
      this.inert = false;
      this.focused = false;
      this.classList = {
        _set: new Set(),
        add: (...cls) => cls.forEach((c) => this.classList._set.add(c)),
        remove: (...cls) => cls.forEach((c) => this.classList._set.delete(c)),
        contains: (c) => this.classList._set.has(c)
      };
      for (const [k, v] of Object.entries(attrs)) {
        this.setAttribute(k, v);
      }
    }
    get firstElementChild() {
      return this.children[0] || null;
    }
    get id() {
      return this.attrs.get('id') || '';
    }
    set id(val) {
      this.attrs.set('id', String(val));
    }
    setAttribute(name, value) {
      const str = String(value);
      this.attrs.set(name, str);
      if (name === 'class') {
        this.classList._set = new Set(str.split(/\s+/).filter(Boolean));
      }
    }
    getAttribute(name) {
      return this.attrs.has(name) ? this.attrs.get(name) : null;
    }
    hasAttribute(name) {
      return this.attrs.has(name);
    }
    removeAttribute(name) {
      this.attrs.delete(name);
    }
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentElement = null;
      }
    }
    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    closest(selector) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (matchesSimpleSelector(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    focus() {
      this.focused = true;
      mockDoc.activeElement = this;
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children) {
          if (matchesSimpleSelector(ch, selector)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
  }

  function matchesSingleSelector(el, sel) {
    const s = sel.trim();
    if (!s) return false;
    if (s === '[data-modal-backdrop]') return el.hasAttribute('data-modal-backdrop');
    if (s === '[data-modal-a11y-inert="true"]') return el.getAttribute('data-modal-a11y-inert') === 'true';
    if (s === '[data-modal-a11y-z="true"]') return el.getAttribute('data-modal-a11y-z') === 'true';
    if (s === '[role="dialog"][data-modal-id]') return el.getAttribute('role') === 'dialog' && el.hasAttribute('data-modal-id');
    if (s === '[role="dialog"]') return el.getAttribute('role') === 'dialog';
    if (s === '[hidden]') return el.hasAttribute('hidden');
    if (s === '[inert]') return el.inert || el.hasAttribute('inert');
    if (s === 'button:not([disabled])') return el.tagName === 'BUTTON' && !el.disabled;
    if (s === 'main') return el.tagName === 'MAIN';
    if (s.startsWith('#')) return el.id === s.slice(1);
    return false;
  }

  function matchesSimpleSelector(el, selector) {
    return selector.split(',').some((part) => matchesSingleSelector(el, part));
  }

  const body = new MiniEl('body');
  const appRoot = new MiniEl('div', { id: 'app' });
  const appShell = new MiniEl('div');
  const skipLink = new MiniEl('a', { 'data-skip-link': '' });
  const header = new MiniEl('header', { id: 'top-header' });
  const mainEl = new MiniEl('main', { id: 'main-content' });
  const srH1 = new MiniEl('h1');
  const viewRoot = new MiniEl('div', { id: 'shop-view-root' });
  const pageControls = new MiniEl('div', { id: 'shop-page-controls' });
  const openerBtn = new MiniEl('button', { id: 'shop-open-inspect-btn' });
  pageControls.appendChild(openerBtn);
  const bottomNav = new MiniEl('nav', { id: 'bottom-nav' });
  const livePolite = new MiniEl('div', { id: LIVE_REGION_POLITE_ID });
  const liveAssertive = new MiniEl('div', { id: LIVE_REGION_ASSERTIVE_ID });
  const scriptEl = new MiniEl('script');

  viewRoot.appendChild(pageControls);
  mainEl.appendChild(srH1);
  mainEl.appendChild(viewRoot);
  appShell.appendChild(skipLink);
  appShell.appendChild(header);
  appShell.appendChild(mainEl);
  appShell.appendChild(bottomNav);
  appRoot.appendChild(appShell);
  body.appendChild(appRoot);
  body.appendChild(livePolite);
  body.appendChild(liveAssertive);
  body.appendChild(scriptEl);

  const mockDoc = {
    body,
    documentElement: body,
    activeElement: openerBtn,
    getElementById: (id) => body.querySelector(`#${id}`),
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    contains: (node) => body.contains(node)
  };

  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  globalThis.document = mockDoc;
  globalThis.window = {
    getComputedStyle: (el) => ({
      display: el.style.display || (el.classList.contains('hidden') ? 'none' : 'block'),
      visibility: el.style.visibility || 'visible'
    })
  };

  try {
    resetModalDialogA11yForTests();

    // 16a. Hidden dialog (via .hidden class or hidden attribute or display:none) must NOT enter modalStack
    const hiddenBackdrop = new MiniEl('div', { id: 'battle-preflight-overlay', class: 'hidden', 'data-modal-backdrop': '' });
    const hiddenDialog = new MiniEl('div', { role: 'dialog', 'aria-modal': 'true', 'data-modal-id': 'battle-preflight', tabindex: '-1' });
    hiddenBackdrop.appendChild(hiddenDialog);
    viewRoot.appendChild(hiddenBackdrop);

    syncModalDialogA11y({ appRoot });
    assert.deepEqual(getActiveModalStack(), [], 'Hidden dialog inside .hidden backdrop must not enter modalStack');
    assert.equal(pageControls.inert, false, 'Hidden dialog must not inert sibling page controls');
    viewRoot.removeChild(hiddenBackdrop);

    // 16b. Visible in-view modal inside <main> must inert <main> siblings + shell siblings, keep backdrop & live regions active
    const modalBackdrop = new MiniEl('div', { id: 'shop-inspect-modal-backdrop', 'data-modal-backdrop': '' });
    const modalDialog = new MiniEl('div', { role: 'dialog', 'aria-modal': 'true', 'data-modal-id': 'shop-inspect', tabindex: '-1' });
    const closeBtn = new MiniEl('button', { id: 'shop-close-inspect-btn' });
    modalDialog.appendChild(closeBtn);
    modalBackdrop.appendChild(modalDialog);
    viewRoot.appendChild(modalBackdrop);

    syncModalDialogA11y({ appRoot });
    assert.deepEqual(getActiveModalStack(), ['shop-inspect'], 'In-view modal must enter modalStack');
    assert.equal(pageControls.inert, true, 'Sibling controls inside <main> must be marked inert');
    assert.equal(pageControls.getAttribute('aria-hidden'), 'true', 'Sibling controls inside <main> must have aria-hidden="true"');
    assert.equal(pageControls.getAttribute('data-modal-a11y-inert'), 'true', 'Sibling controls inside <main> must have data-modal-a11y-inert="true"');
    assert.equal(srH1.inert, true, 'Other <main> siblings must be marked inert');
    assert.equal(header.inert, true, 'TopHeader must be marked inert');
    assert.equal(bottomNav.inert, true, 'BottomNav must be marked inert');
    assert.equal(skipLink.inert, true, 'Skip link must be marked inert');
    assert.equal(mainEl.inert, false, 'Ancestor <main> must NOT be marked inert');
    assert.equal(viewRoot.inert, false, 'Ancestor view root must NOT be marked inert');
    assert.equal(modalBackdrop.inert, false, 'Modal backdrop wrapper must NOT be marked inert');
    assert.equal(modalDialog.inert, false, 'Active modal dialog must NOT be marked inert');
    assert.equal(livePolite.inert, false, 'Live announcer region must stay non-inert');
    assert.equal(scriptEl.inert, false, 'Script tags must stay non-inert');
    assert.equal(mockDoc.activeElement, closeBtn, 'Focus must move inside the newly opened in-view modal');

    // 16c. Closing the in-view modal clears every data-modal-a11y-inert marker and restores focus to opener
    viewRoot.removeChild(modalBackdrop);
    syncModalDialogA11y({ appRoot });
    assert.deepEqual(getActiveModalStack(), [], 'Closing in-view modal must empty modalStack');
    assert.equal(body.querySelectorAll('[data-modal-a11y-inert="true"]').length, 0, 'Closing modal must clear all data-modal-a11y-inert markers');
    assert.equal(pageControls.inert, false, 'Closing modal must restore page controls interactivity');
    assert.equal(header.inert, false, 'Closing modal must restore TopHeader interactivity');
    assert.equal(bottomNav.inert, false, 'Closing modal must restore BottomNav interactivity');

    // 16d. Body-mounted modal (e.g. InteractiveCelebrationOverlay) must inert #app, keep live regions active, and focus dialog when data-modal-initial-focus="dialog"
    const bodyBackdrop = new MiniEl('div', { id: 'interactive-celebration-container', 'data-modal-backdrop': '' });
    const bodyDialog = new MiniEl('div', {
      role: 'dialog',
      'aria-modal': 'true',
      'data-modal-id': 'interactive-celebration',
      'data-modal-initial-focus': 'dialog',
      tabindex: '-1'
    });
    const doneBtn = new MiniEl('button', { id: 'interactive-celebration-close-btn' });
    bodyDialog.appendChild(doneBtn);
    bodyBackdrop.appendChild(bodyDialog);
    body.appendChild(bodyBackdrop);

    syncModalDialogA11y({ appRoot });
    assert.deepEqual(getActiveModalStack(), ['interactive-celebration'], 'Body-mounted modal must enter modalStack');
    assert.equal(appRoot.inert, true, 'Body-mounted modal must inert #app');
    assert.equal(livePolite.inert, false, 'Body-mounted modal must NOT inert polite live region');
    assert.equal(liveAssertive.inert, false, 'Body-mounted modal must NOT inert assertive live region');
    assert.equal(scriptEl.inert, false, 'Body-mounted modal must NOT inert script tags');
    assert.equal(mockDoc.activeElement, bodyDialog, 'data-modal-initial-focus="dialog" must focus the dialog itself');

    body.removeChild(bodyBackdrop);
    syncModalDialogA11y({ appRoot });
    assert.equal(appRoot.inert, false, 'Closing body-mounted modal must restore #app');
    assert.equal(body.querySelectorAll('[data-modal-a11y-inert="true"]').length, 0, 'Closing body-mounted modal must clear all inert markers');

    // 16e. lazy-modal-fallback retry render keeps modal mounted, preserves background inert, avoids opener focus bounce, and moves focus to Close
    mockDoc.activeElement = openerBtn;
    const fallbackBackdrop = new MiniEl('div', { id: 'lazy-modal-fallback-backdrop', 'data-modal-fallback-backdrop': 'pet_locker' });
    const fallbackDialog = new MiniEl('div', {
      role: 'dialog',
      'aria-modal': 'true',
      'data-modal-id': 'lazy-modal-fallback',
      'data-modal-fallback': 'pet_locker',
      'data-modal-fallback-status': 'failed',
      tabindex: '-1'
    });
    const retryBtn = new MiniEl('button', { id: 'fallback-retry-btn', 'data-modal-fallback-retry': 'pet_locker' });
    const fallbackCloseBtn = new MiniEl('button', { id: 'fallback-close-btn', 'data-modal-fallback-close': 'pet_locker' });
    fallbackDialog.appendChild(retryBtn);
    fallbackDialog.appendChild(fallbackCloseBtn);
    fallbackBackdrop.appendChild(fallbackDialog);
    appShell.appendChild(fallbackBackdrop);

    syncModalDialogA11y({
      appRoot,
      beforeRenderFocus: { element: openerBtn, selector: '#shop-open-inspect-btn', modalId: null }
    });
    assert.deepEqual(getActiveModalStack(), ['lazy-modal-fallback'], 'lazy-modal-fallback must enter modalStack');
    assert.equal(mockDoc.activeElement, retryBtn, 'Initial failed fallback must focus Try again button');
    assert.equal(header.inert, true, 'Background header must be inert while fallback is open');
    assert.equal(mainEl.inert, true, 'Background main must be inert while fallback is open');

    // Track any focus bounce to openerBtn or mainEl during the retry transition
    let openerFocusCount = 0;
    let mainFocusCount = 0;
    const origOpenerFocus = openerBtn.focus.bind(openerBtn);
    const origMainFocus = mainEl.focus.bind(mainEl);
    openerBtn.focus = () => {
      openerFocusCount++;
      origOpenerFocus();
    };
    mainEl.focus = () => {
      mainFocusCount++;
      origMainFocus();
    };

    // Simulate synchronous retry render: Try again is removed, Close remains, lazy-modal-fallback stays mounted
    fallbackDialog.setAttribute('data-modal-fallback-status', 'loading');
    fallbackDialog.removeChild(retryBtn);
    syncModalDialogA11y({
      appRoot,
      beforeRenderFocus: { element: retryBtn, selector: '#fallback-retry-btn', modalId: 'lazy-modal-fallback' }
    });
    assert.deepEqual(getActiveModalStack(), ['lazy-modal-fallback'], 'Retry render must keep lazy-modal-fallback on modalStack');
    assert.equal(openerFocusCount, 0, 'Retry render must NOT bounce focus back to page opener');
    assert.equal(mainFocusCount, 0, 'Retry render must NOT bounce focus to <main>');
    assert.equal(header.inert, true, 'Background header must stay inert across retry render');
    assert.equal(mainEl.inert, true, 'Background main must stay inert across retry render');
    assert.equal(bottomNav.inert, true, 'Background bottomNav must stay inert across retry render');
    assert.equal(mockDoc.activeElement, fallbackCloseBtn, 'Focus must move cleanly to remaining Close button inside fallback dialog');

    // 16f. Direct handoff from lazy-modal-fallback to newly loaded modal preserves original page opener
    appShell.removeChild(fallbackBackdrop);
    const loadedBackdrop = new MiniEl('div', { id: 'pet-locker-backdrop', 'data-modal-backdrop': '' });
    const loadedDialog = new MiniEl('div', {
      role: 'dialog',
      'aria-modal': 'true',
      'data-modal-id': 'pet-locker',
      tabindex: '-1'
    });
    const loadedCloseBtn = new MiniEl('button', { id: 'pet-locker-close-btn' });
    loadedDialog.appendChild(loadedCloseBtn);
    loadedBackdrop.appendChild(loadedDialog);
    appShell.appendChild(loadedBackdrop);

    syncModalDialogA11y({
      appRoot,
      beforeRenderFocus: { element: fallbackCloseBtn, selector: '#fallback-close-btn', modalId: 'lazy-modal-fallback' }
    });
    assert.deepEqual(getActiveModalStack(), ['pet-locker'], 'Loaded modal must replace lazy-modal-fallback on modalStack');
    assert.equal(mockDoc.activeElement, loadedCloseBtn, 'Focus must move inside newly loaded modal');
    assert.equal(header.inert, true, 'Background must remain inert when loaded modal mounts');

    // Closing the newly loaded modal must restore focus to the original page opener (not <main> or body)
    appShell.removeChild(loadedBackdrop);
    syncModalDialogA11y({ appRoot });
    assert.deepEqual(getActiveModalStack(), [], 'Closing loaded modal must empty modalStack');
    assert.equal(header.inert, false, 'Closing loaded modal must restore background interactivity');
    assert.equal(mockDoc.activeElement, openerBtn, 'Closing retried modal must restore focus to original page opener');
    assert.equal(openerFocusCount, 1, 'Original page opener must be focused once on final modal close');
    assert.equal(mainFocusCount, 0, 'Closing retried modal must not fall back to <main> when opener exists');

    // 16g. Body-mounted overlays (#interactive-celebration-container, #chore-photo-modal-root, #arcade-modal-root)
    // must elevate above z-[60]..z-100 #app modals and clear z-index + inert cleanly on close.
    const appModalCases = [
      { id: 'reward-modal-backdrop', modalId: 'reward', zClass: 'fixed inset-0 z-[60]', expectedMinZ: 100 },
      { id: 'feedback-notice-backdrop', modalId: 'feedback-notice', zClass: 'fixed inset-0 z-[65]', expectedMinZ: 100 },
      { id: 'preview-signup-sheet', modalId: 'preview-signup', zClass: 'fixed inset-0 z-[70]', expectedMinZ: 100, directDialog: true },
      { id: 'gift-crate-modal-backdrop', modalId: 'gift-crate', zClass: 'fixed inset-0 z-100', expectedMinZ: 100 },
      { id: 'custom-high-z-backdrop', modalId: 'custom-high-z', zClass: 'fixed inset-0 z-[150]', expectedMinZ: 150 }
    ];
    const bodyOverlayCases = [
      {
        rootId: 'interactive-celebration-container',
        modalId: 'interactive-celebration',
        hasBackdropAttr: true,
        directDialog: false
      },
      {
        rootId: 'chore-photo-modal-root',
        modalId: 'chore-photo-proof',
        hasBackdropAttr: false,
        directDialog: false
      },
      {
        rootId: 'arcade-modal-root',
        modalId: 'arcade',
        hasBackdropAttr: false,
        directDialog: true
      }
    ];

    for (const appCase of appModalCases) {
      for (const overlayCase of bodyOverlayCases) {
        resetModalDialogA11yForTests();
        mockDoc.activeElement = openerBtn;

        let lowerRoot;
        let lowerCloseBtn;
        if (appCase.directDialog) {
          lowerRoot = new MiniEl('div', {
            id: appCase.id,
            role: 'dialog',
            'aria-modal': 'true',
            'data-modal-id': appCase.modalId,
            class: appCase.zClass,
            tabindex: '-1'
          });
          lowerCloseBtn = new MiniEl('button', { id: `${appCase.modalId}-close-btn` });
          lowerRoot.appendChild(lowerCloseBtn);
        } else {
          lowerRoot = new MiniEl('div', { id: appCase.id, class: appCase.zClass });
          const lowerDialog = new MiniEl('div', {
            role: 'dialog',
            'aria-modal': 'true',
            'data-modal-id': appCase.modalId,
            tabindex: '-1'
          });
          lowerCloseBtn = new MiniEl('button', { id: `${appCase.modalId}-close-btn` });
          lowerDialog.appendChild(lowerCloseBtn);
          lowerRoot.appendChild(lowerDialog);
        }
        appShell.appendChild(lowerRoot);
        syncModalDialogA11y({ appRoot });
        assert.deepEqual(getActiveModalStack(), [appCase.modalId]);
        assert.equal(mockDoc.activeElement, lowerCloseBtn);

        let overlayRoot;
        let overlayDialog;
        if (overlayCase.directDialog) {
          overlayRoot = new MiniEl('div', {
            id: overlayCase.rootId,
            role: 'dialog',
            'aria-modal': 'true',
            'data-modal-id': overlayCase.modalId,
            'data-modal-initial-focus': 'dialog',
            class: 'fixed inset-0 z-50',
            tabindex: '-1'
          });
          overlayDialog = overlayRoot;
        } else {
          const rootAttrs = { id: overlayCase.rootId, class: 'fixed inset-0 z-50' };
          if (overlayCase.hasBackdropAttr) rootAttrs['data-modal-backdrop'] = '';
          overlayRoot = new MiniEl('div', rootAttrs);
          overlayDialog = new MiniEl('div', {
            role: 'dialog',
            'aria-modal': 'true',
            'data-modal-id': overlayCase.modalId,
            tabindex: '-1'
          });
          const overlayCloseBtn = new MiniEl('button', { id: `${overlayCase.modalId}-close-btn` });
          overlayDialog.appendChild(overlayCloseBtn);
          overlayRoot.appendChild(overlayDialog);
        }
        body.appendChild(overlayRoot);

        syncModalDialogA11y({
          appRoot,
          externalOpener: { element: lowerCloseBtn, selector: `#${lowerCloseBtn.id}`, modalId: appCase.modalId }
        });

        assert.deepEqual(getActiveModalStack(), [appCase.modalId, overlayCase.modalId]);
        assert.equal(appRoot.inert, true, `${overlayCase.rootId} must mark #app inert over ${appCase.id}`);
        assert.equal(livePolite.inert, false, 'Polite live region must remain non-inert');
        assert.equal(liveAssertive.inert, false, 'Assertive live region must remain non-inert');
        assert.equal(
          overlayRoot.getAttribute('data-modal-a11y-z'),
          'true',
          `${overlayCase.rootId} must receive data-modal-a11y-z="true" over ${appCase.id}`
        );
        const appliedZ = Number.parseInt(overlayRoot.style.zIndex, 10);
        assert.ok(
          Number.isFinite(appliedZ) && appliedZ > appCase.expectedMinZ,
          `${overlayCase.rootId} inline z-index (${overlayRoot.style.zIndex}) must be > ${appCase.expectedMinZ} over ${appCase.id}`
        );

        // Hiding the body-mounted overlay while still in DOM clears data-modal-a11y-z and inline zIndex
        overlayRoot.classList.add('hidden');
        syncModalDialogA11y({ appRoot });
        assert.deepEqual(getActiveModalStack(), [appCase.modalId]);
        assert.equal(appRoot.inert, false, `Closing ${overlayCase.rootId} must remove inert from #app`);
        assert.equal(overlayRoot.getAttribute('data-modal-a11y-z'), null, `Closing ${overlayCase.rootId} must clear data-modal-a11y-z`);
        assert.equal(overlayRoot.style.zIndex, '', `Closing ${overlayCase.rootId} must clear inline zIndex`);
        assert.equal(body.querySelectorAll('[data-modal-a11y-z="true"]').length, 0, 'No stale data-modal-a11y-z markers may remain');
        assert.equal(mockDoc.activeElement, lowerCloseBtn, `Closing ${overlayCase.rootId} must restore focus to lower modal control`);

        // Remove overlay from body and close lower #app modal
        body.removeChild(overlayRoot);
        appShell.removeChild(lowerRoot);
        syncModalDialogA11y({ appRoot });
        assert.deepEqual(getActiveModalStack(), []);
        assert.equal(appRoot.inert, false);
      }
    }

    // 16h. Closing a body-mounted overlay when RewardModal closes before stars (unlimited timer mode handoff)
    // must clear data-modal-a11y-z, inline zIndex, and #app inert, and restore focus to <main> or live opener.
    {
      resetModalDialogA11yForTests();
      mockDoc.activeElement = openerBtn;

      // Mount RewardModal (z-[60]) inside #app
      const rewardBackdrop = new MiniEl('div', { id: 'reward-modal-backdrop', class: 'fixed inset-0 z-[60]' });
      const rewardDialog = new MiniEl('div', {
        role: 'dialog',
        'aria-modal': 'true',
        'data-modal-id': 'reward',
        tabindex: '-1'
      });
      const starsBtn = new MiniEl('button', { id: 'reward-modal-stars-btn' });
      rewardDialog.appendChild(starsBtn);
      rewardBackdrop.appendChild(rewardDialog);
      appShell.appendChild(rewardBackdrop);
      syncModalDialogA11y({ appRoot });
      assert.deepEqual(getActiveModalStack(), ['reward']);
      assert.equal(mockDoc.activeElement, starsBtn);

      // Simulate clicking #reward-modal-stars-btn in unlimited timer mode:
      // 1) Even if #interactive-celebration-container mounts before rAF removes #reward-modal-backdrop,
      //    elevation puts it strictly above z-[60] (> 100) so touch/keyboard input is never blocked.
      const starsOverlay = new MiniEl('div', {
        id: 'interactive-celebration-container',
        'data-modal-backdrop': '',
        class: 'fixed inset-0 z-50'
      });
      const starsDialog = new MiniEl('div', {
        role: 'dialog',
        'aria-modal': 'true',
        'data-modal-id': 'interactive-celebration',
        'data-modal-initial-focus': 'dialog',
        tabindex: '-1'
      });
      const starsDoneBtn = new MiniEl('button', { id: 'interactive-celebration-close-btn' });
      starsDialog.appendChild(starsDoneBtn);
      starsOverlay.appendChild(starsDialog);
      body.appendChild(starsOverlay);

      syncModalDialogA11y({
        appRoot,
        externalOpener: { element: starsBtn, selector: '#reward-modal-stars-btn', modalId: 'reward' }
      });
      assert.equal(starsOverlay.getAttribute('data-modal-a11y-z'), 'true');
      assert.ok(Number.parseInt(starsOverlay.style.zIndex, 10) > 100, 'Celebration overlay must elevate above 100 while RewardModal is still mounted');
      assert.equal(appRoot.inert, true);
      assert.equal(mockDoc.activeElement, starsDialog);

      // 2) Next animation frame removes #reward-modal-backdrop (store.closeReward() rendered)
      appShell.removeChild(rewardBackdrop);
      syncModalDialogA11y({ appRoot });
      assert.deepEqual(getActiveModalStack(), ['interactive-celebration']);
      assert.equal(starsOverlay.getAttribute('data-modal-a11y-z'), null, 'Elevated z marker clears once RewardModal unmounts');
      assert.equal(starsOverlay.style.zIndex, '', 'Inline zIndex clears once RewardModal unmounts');
      assert.equal(appRoot.inert, true, '#app stays inert while celebration overlay is active');

      // 3) User taps Done / presses Escape to close celebration overlay
      body.removeChild(starsOverlay);
      syncModalDialogA11y({ appRoot });
      assert.deepEqual(getActiveModalStack(), []);
      assert.equal(appRoot.inert, false, 'Closing celebration overlay must remove inert from #app');
      assert.equal(body.querySelectorAll('[data-modal-a11y-inert="true"]').length, 0);
      assert.equal(body.querySelectorAll('[data-modal-a11y-z="true"]').length, 0);
      assert.equal(mockDoc.activeElement, mainEl, 'Closing celebration after RewardModal closed must restore focus cleanly to <main>');
    }
  } finally {
    resetModalDialogA11yForTests();
    globalThis.document = prevDocument;
    globalThis.window = prevWindow;
  }
}

// 17. Closing a modal whose opener disappeared focuses <main> with preventScroll: true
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

// 18. Verify RewardModal #reward-modal-stars-btn closes reward timer, WebGL shader, and reward modal before launching stars
{
  const rewardSrc = read('src/components/RewardModal.js');
  const starsHandlerMatch = rewardSrc.match(/const starsBtn = document\.getElementById\('reward-modal-stars-btn'\);[\s\S]*?triggerInteractiveCelebration\(55\);[\s\S]*?\}\);/);
  assert.ok(starsHandlerMatch, 'RewardModal must bind click handler on #reward-modal-stars-btn');
  const starsHandler = starsHandlerMatch[0];
  const clearTimerIdx = starsHandler.indexOf('clearRewardAutoCloseTimers()');
  const stopShaderIdx = starsHandler.indexOf('stopCelebrationShader()');
  const closeRewardIdx = starsHandler.indexOf('store.closeReward()');
  const triggerIdx = starsHandler.indexOf('triggerInteractiveCelebration(55)');
  assert.ok(clearTimerIdx >= 0 && clearTimerIdx < triggerIdx, '#reward-modal-stars-btn must stop reward timer before launching stars');
  assert.ok(stopShaderIdx >= 0 && stopShaderIdx < triggerIdx, '#reward-modal-stars-btn must stop WebGL shader before launching stars');
  assert.ok(closeRewardIdx >= 0 && closeRewardIdx < triggerIdx, '#reward-modal-stars-btn must call store.closeReward() before launching stars');

  // Ensure dismissRewardModal remains intact for Escape and backdrop clicks
  const dismissMatch = rewardSrc.match(/export function dismissRewardModal\(\) \{[\s\S]*?\n\}/);
  assert.ok(dismissMatch, 'RewardModal must export dismissRewardModal()');
  assert.ok(dismissMatch[0].includes('closeInteractiveCelebration()'), 'dismissRewardModal must still close any active celebration');
  assert.ok(dismissMatch[0].includes('store.closeReward()'), 'dismissRewardModal must still close the reward modal');

  // Verify unlimited timer mode ('off') resolves celebration duration to null (no auto-close) so touch/Done button must stay accessible
  const { resolveTimerDurationMs, TIMER_MODES } = await import('../src/utils/adjustableTimer.js');
  assert.equal(resolveTimerDurationMs(15000, TIMER_MODES.OFF), null, 'Unlimited timer mode (off) must resolve celebration duration to null');
  assert.equal(resolveTimerDurationMs(15000, TIMER_MODES.STANDARD), 15000, 'Standard timer mode must keep 15s celebration duration');
}

console.log('✅ All 10 global modals, 18 in-view modals, 2 component overlays, ancestor-chain inert isolation, body-mounted z-index elevation, reward-to-stars handoff, and preventScroll fallback passed!');
