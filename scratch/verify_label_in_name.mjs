// WCAG 2.2 SC 2.5.3 (Label in Name) regression checks across TopHeader,
// DashboardView, BattleView, HeroHQView, DancePartyView, GiftCrateModal,
// MysterySurpriseModal, LetterSoundsView, PetSanctuaryView, FridgeDisplayView,
// and StoryLibraryView.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { LETTER_SOUNDS } from '../shared/phonics.js';
import { renderDecorativeIcon, buildLabelInName, syncLabelInName } from '../src/utils/ariaControls.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import { renderDashboardView } from '../src/views/DashboardView.js';
import {
  renderBattleView,
  startBattle,
  activateMintyShield,
  abandonBattleIfRunning
} from '../src/views/BattleView.js';
import { hanaBattle3DService } from '../src/services/hanaBattle3DService.js';
import { renderHeroHQView, attachHeroHQListeners } from '../src/views/HeroHQView.js';
import { renderDancePartyView, setArcadeSegment } from '../src/views/DancePartyView.js';
import { renderGiftCrateWidget, renderGiftCrateModal } from '../src/components/GiftCrateModal.js';
import { renderMysterySurpriseModal } from '../src/components/MysterySurpriseModal.js';
import { renderLetterSoundsView } from '../src/views/LetterSoundsView.js';
import { renderPetSanctuaryView } from '../src/views/PetSanctuaryView.js';
import { renderFridgeDisplayView } from '../src/views/FridgeDisplayView.js';
import { setFridgeMode } from '../src/services/fridgeModeService.js';
import { renderStoryLibraryView, __resetStoryLibraryStateForTests } from '../src/views/StoryLibraryView.js';

let failed = 0;
const check = (name, fn) => {
  try {
    fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ❌ ${name}\n     ${err.message}`);
  }
};

const BASIC_HTML_ENTITIES = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' '
};

function decodeBasicEntities(str) {
  return String(str || '').replace(
    /&(?:amp|lt|gt|quot|#39|nbsp);/g,
    (entity) => BASIC_HTML_ENTITIES[entity] ?? entity
  );
}

function normalizeLabel(str) {
  return decodeBasicEntities(str).replace(/\s+/g, ' ').trim().toLowerCase();
}

function extractAttr(openTag, attr) {
  const lower = openTag.toLowerCase();
  const needle = `${attr.toLowerCase()}="`;
  let idx = lower.indexOf(needle);
  while (idx !== -1) {
    const prev = idx === 0 ? ' ' : lower[idx - 1];
    if (prev === ' ' || prev === '\t' || prev === '\n' || prev === '\r') {
      const start = idx + needle.length;
      const end = openTag.indexOf('"', start);
      if (end !== -1) return decodeBasicEntities(openTag.slice(start, end));
      return null;
    }
    idx = lower.indexOf(needle, idx + needle.length);
  }
  return null;
}

function hasClassToken(openTag, token) {
  const cls = extractAttr(openTag, 'class');
  if (!cls) return false;
  return cls.split(/\s+/).includes(token);
}

/**
 * Extracts all `<tagName ...>...</tagName>` elements using indexOf scanning
 * (no HTML tag regexes).
 */
function extractElements(html, tagName) {
  const results = [];
  const lower = html.toLowerCase();
  const openPrefix = `<${tagName.toLowerCase()}`;
  const closeToken = `</${tagName.toLowerCase()}>`;
  let pos = 0;
  while (pos < html.length) {
    const start = lower.indexOf(openPrefix, pos);
    if (start === -1) break;
    const afterName = lower[start + openPrefix.length];
    if (afterName && !/[\s>]/.test(afterName)) {
      pos = start + openPrefix.length;
      continue;
    }
    const openEnd = html.indexOf('>', start);
    if (openEnd === -1) break;
    const closeStart = lower.indexOf(closeToken, openEnd + 1);
    if (closeStart === -1) break;

    const openTag = html.slice(start, openEnd + 1);
    const innerHtml = html.slice(openEnd + 1, closeStart);
    results.push({ tagName: tagName.toLowerCase(), openTag, innerHtml });
    pos = closeStart + closeToken.length;
  }
  return results;
}

function extractButtons(html) {
  return extractElements(html, 'button');
}

function extractLinks(html) {
  return extractElements(html, 'a');
}

/**
 * Walks an HTML fragment with indexOf to compute visible text, accessible
 * text (including .sr-only, excluding aria-hidden="true"), and any unhidden
 * Material Symbols spans inside the fragment.
 */
function inspectButtonFragment(innerHtml) {
  const voidTags = new Set(['img', 'br', 'hr', 'input', 'meta', 'link', 'source', 'path', 'circle', 'rect', 'line', 'polygon']);
  const stack = [];
  let visibleText = '';
  let accessibleText = '';
  const unhiddenMaterialIcons = [];

  let i = 0;
  while (i < innerHtml.length) {
    const lt = innerHtml.indexOf('<', i);
    if (lt === -1) {
      const textChunk = innerHtml.slice(i);
      const isHidden = stack.some((f) => f.ariaHidden);
      const isSrOnly = stack.some((f) => f.srOnly);
      const isMaterial = stack.some((f) => f.isMaterial);
      if (!isHidden) {
        accessibleText += textChunk;
        if (!isSrOnly && !isMaterial) visibleText += textChunk;
      }
      break;
    }

    if (lt > i) {
      const textChunk = innerHtml.slice(i, lt);
      const isHidden = stack.some((f) => f.ariaHidden);
      const isSrOnly = stack.some((f) => f.srOnly);
      const isMaterial = stack.some((f) => f.isMaterial);
      if (!isHidden) {
        accessibleText += textChunk;
        if (!isSrOnly && !isMaterial) visibleText += textChunk;
      }
    }

    if (innerHtml.startsWith('<!--', lt)) {
      const commentEnd = innerHtml.indexOf('-->', lt + 4);
      i = commentEnd === -1 ? innerHtml.length : commentEnd + 3;
      continue;
    }

    const gt = innerHtml.indexOf('>', lt + 1);
    if (gt === -1) break;

    const rawTag = innerHtml.slice(lt, gt + 1);
    const inside = innerHtml.slice(lt + 1, gt).trim();
    if (inside.startsWith('/')) {
      const closeName = inside.slice(1).trim().toLowerCase().split(/\s+/)[0];
      for (let s = stack.length - 1; s >= 0; s -= 1) {
        if (stack[s].tag === closeName) {
          stack.splice(s);
          break;
        }
      }
      i = gt + 1;
      continue;
    }

    const selfClosing = inside.endsWith('/');
    const tagName = inside.split(/[\s/>]/)[0].toLowerCase();
    const ariaHidden = extractAttr(rawTag, 'aria-hidden') === 'true';
    const srOnly = hasClassToken(rawTag, 'sr-only');
    const isMaterial = hasClassToken(rawTag, 'material-symbols-outlined');

    const parentHidden = stack.some((f) => f.ariaHidden);
    if (isMaterial && !ariaHidden && !parentHidden) {
      const closeIdx = innerHtml.toLowerCase().indexOf(`</${tagName}>`, gt + 1);
      const ligature = closeIdx === -1 ? '' : innerHtml.slice(gt + 1, closeIdx).trim();
      unhiddenMaterialIcons.push(ligature || rawTag);
    }

    if (!selfClosing && !voidTags.has(tagName)) {
      stack.push({ tag: tagName, ariaHidden, srOnly, isMaterial });
    }
    i = gt + 1;
  }

  return {
    visibleText: decodeBasicEntities(visibleText).replace(/\s+/g, ' ').trim(),
    accessibleText: decodeBasicEntities(accessibleText).replace(/\s+/g, ' ').trim(),
    unhiddenMaterialIcons
  };
}

/**
 * Shared HTML interactive-element audit helper for WCAG 2.2 SC 2.5.3
 * (Label in Name) and unhidden Material Symbols ligatures.
 */
function auditElementsLabelInName(
  elements,
  viewName,
  elementKind,
  { checkUnhiddenMaterialIcons = true, allowEmptyIconButtons = false } = {}
) {
  const violations = [];

  for (const { openTag, innerHtml } of elements) {
    const id = extractAttr(openTag, 'id');
    const ariaLabel = extractAttr(openTag, 'aria-label');
    const labelRef = id ? `#${id}` : openTag.slice(0, 80);
    const { visibleText, accessibleText, unhiddenMaterialIcons } = inspectButtonFragment(innerHtml);

    if (checkUnhiddenMaterialIcons && unhiddenMaterialIcons.length > 0) {
      violations.push(
        `${viewName} (${labelRef}): unhidden Material Symbols ligature(s) ${JSON.stringify(unhiddenMaterialIcons)}`
      );
    }

    const hasSpokenVisibleText = /[a-z0-9]/i.test(visibleText);
    if (ariaLabel !== null && hasSpokenVisibleText) {
      const normAria = normalizeLabel(ariaLabel);
      const normVisible = normalizeLabel(visibleText);
      if (!normAria.startsWith(normVisible)) {
        violations.push(
          `${viewName} (${labelRef}): aria-label "${ariaLabel}" does not start with visible text "${visibleText}"`
        );
      }
    }

    const effectiveName = ariaLabel !== null ? ariaLabel.trim() : accessibleText;
    if (!allowEmptyIconButtons && !effectiveName) {
      violations.push(`${viewName} (${labelRef}): ${elementKind} has empty accessible name`);
    }
  }

  assert.equal(
    violations.length,
    0,
    `${viewName} SC 2.5.3 audit failed:\n     - ${violations.join('\n     - ')}`
  );
  return elements;
}

/**
 * Reusable HTML button audit helper for WCAG 2.2 SC 2.5.3 (Label in Name)
 * and unhidden Material Symbols ligatures.
 */
export function auditButtonsLabelInName(html, viewName, options = {}) {
  return auditElementsLabelInName(extractButtons(html), viewName, 'button', options);
}

/**
 * Reusable HTML anchor (`<a>`) audit helper for WCAG 2.2 SC 2.5.3 (Label in Name)
 * and unhidden Material Symbols ligatures.
 */
export function auditLinksLabelInName(html, viewName, options = {}) {
  return auditElementsLabelInName(extractLinks(html), viewName, 'link', options);
}

/**
 * Audits both `<button>` and `<a>` elements for WCAG 2.2 SC 2.5.3 compliance.
 */
export function auditInteractiveLabelInName(html, viewName, options = {}) {
  const buttons = auditButtonsLabelInName(html, `${viewName} (<button>)`, options);
  const links = auditLinksLabelInName(html, `${viewName} (<a>)`, options);
  return { buttons, links };
}

console.log('\n♿ WCAG 2.2 SC 2.5.3 Label in Name regression checks');

check('ariaControls: renderDecorativeIcon, buildLabelInName, and syncLabelInName follow WCAG 2.2 G208/G211', () => {
  const mat = renderDecorativeIcon({
    icon: 'shield_person',
    material: true,
    className: 'text-base text-secondary',
    style: "font-variation-settings: 'FILL' 1;"
  });
  assert.ok(mat.includes('aria-hidden="true"'), 'Material icon must set aria-hidden="true"');
  assert.ok(mat.includes('material-symbols-outlined'), 'Material icon must include material-symbols-outlined');
  assert.ok(mat.includes('>shield_person</span>'), 'Material icon must preserve ligature token');

  const emoji = renderDecorativeIcon('🎁', { className: 'text-2xl' });
  assert.equal(emoji, '<span class="text-2xl" aria-hidden="true">🎁</span>');

  assert.equal(buildLabelInName('Parents', 'Admin Portal'), 'Parents, Admin Portal');
  assert.equal(buildLabelInName('TAP ME!', 'Open surprise gift box'), 'TAP ME! Open surprise gift box');
  assert.equal(buildLabelInName('LV 1', 'Tap Leo to giggle'), 'LV 1, Tap Leo to giggle');
  assert.equal(buildLabelInName('Parents', ''), 'Parents');
  assert.equal(buildLabelInName('Parents', 'Parents, Admin Portal'), 'Parents, Admin Portal');

  const mockBtn = document.createElement('button');
  const mockLabel = document.createElement('span');
  const activeAria = syncLabelInName(mockBtn, '5s', 'Minty Shield active', { labelEl: mockLabel });
  assert.equal(mockLabel.textContent, '5s');
  assert.equal(activeAria, '5s, Minty Shield active');
  assert.equal(mockBtn.getAttribute('aria-label'), '5s, Minty Shield active');

  const idleAria = syncLabelInName(mockBtn, 'SHIELD', 'Minty Shield', { labelEl: mockLabel });
  assert.equal(mockLabel.textContent, 'SHIELD');
  assert.equal(idleAria, 'SHIELD, Minty Shield');
  assert.equal(mockBtn.getAttribute('aria-label'), 'SHIELD, Minty Shield');

  const directBtn = document.createElement('button');
  const directAria = syncLabelInName(directBtn, 'TAP RAPIDLY!', 'Hatch egg');
  assert.equal(directBtn.textContent, 'TAP RAPIDLY!');
  assert.equal(directAria, 'TAP RAPIDLY! Hatch egg');
  assert.equal(directBtn.getAttribute('aria-label'), 'TAP RAPIDLY! Hatch egg');
});

check('TopHeader: #header-lock-btn hides settings icon and names the button "Parents"', () => {
  const html = renderTopHeader();
  const buttons = auditButtonsLabelInName(html, 'TopHeader');
  const lockBtn = buttons.find((b) => extractAttr(b.openTag, 'id') === 'header-lock-btn');
  assert.ok(lockBtn, 'missing #header-lock-btn');

  const ariaLabel = extractAttr(lockBtn.openTag, 'aria-label');
  const { visibleText, unhiddenMaterialIcons } = inspectButtonFragment(lockBtn.innerHtml);
  assert.equal(visibleText, '');
  assert.equal(unhiddenMaterialIcons.length, 0);
  assert.equal(ariaLabel, 'Parents');
});

check('DashboardView: full dashboard avatar/pet triggers start accessible names with visible level badges', () => {
  const prevStage = store.state.household?.onboardingStage;
  const hero = store.state.selectedHero;
  const prevHeroStage = hero?.onboardingStage;
  const prevStarter = hero?.hasChosenStarterPet;
  const prevUnlocked = Array.isArray(hero?.unlockedPetIds) ? [...hero.unlockedPetIds] : [];
  try {
    if (store.state.household) store.state.household.onboardingStage = 'completed';
    if (hero) {
      hero.onboardingStage = 'completed';
      hero.hasChosenStarterPet = true;
      hero.unlockedPetIds = hero.unlockedPetIds?.length ? hero.unlockedPetIds : ['1'];
    }
    const html = renderDashboardView();
    const buttons = auditButtonsLabelInName(html, 'DashboardView');

    const avatarBtn = buttons.find((b) => extractAttr(b.openTag, 'id') === 'dash-hero-avatar-trigger');
    assert.ok(avatarBtn, 'missing #dash-hero-avatar-trigger');
    const avatarVisible = inspectButtonFragment(avatarBtn.innerHtml).visibleText;
    const avatarAria = extractAttr(avatarBtn.openTag, 'aria-label');
    assert.ok(avatarVisible.startsWith('LV '), `expected LV badge visible text, got "${avatarVisible}"`);
    assert.ok(
      normalizeLabel(avatarAria).startsWith(normalizeLabel(avatarVisible)),
      `#dash-hero-avatar-trigger aria-label "${avatarAria}" must start with "${avatarVisible}"`
    );

    const habitsTab = buttons.find((b) => extractAttr(b.openTag, 'id') === 'dash-quest-tab-habits');
    assert.ok(habitsTab, 'missing #dash-quest-tab-habits');
    assert.ok(inspectButtonFragment(habitsTab.innerHtml).visibleText.startsWith('Habits'), 'Habits tab has visible text');
  } finally {
    if (store.state.household) store.state.household.onboardingStage = prevStage;
    if (hero) {
      hero.onboardingStage = prevHeroStage;
      hero.hasChosenStarterPet = prevStarter;
      hero.unlockedPetIds = prevUnlocked;
    }
  }
});

check('HeroHQView: stage buttons, 4 gear slots, and showcase modal buttons pass SC 2.5.3 with zero unhidden ligatures', () => {
  const html = renderHeroHQView();
  const buttons = auditButtonsLabelInName(html, 'HeroHQView');

  for (const id of [
    'hq-weapon-spotlight-pedestal',
    'hq-slot-rug',
    'hq-roaming-pet',
    'hq-slot-bed',
    'hq-slot-petLounge',
    'hq-slot-desk',
    'hq-slot-decor'
  ]) {
    const btn = buttons.find((b) => extractAttr(b.openTag, 'id') === id);
    assert.ok(btn, `missing HeroHQ stage button #${id}`);
    assert.equal(extractAttr(btn.openTag, 'aria-label'), null, `#${id} should use native visible text instead of conflicting aria-label`);
    const { visibleText, accessibleText } = inspectButtonFragment(btn.innerHtml);
    assert.ok(visibleText.length > 0, `#${id} must have visible text`);
    assert.ok(
      normalizeLabel(accessibleText).startsWith(normalizeLabel(visibleText)),
      `#${id} accessible name "${accessibleText}" must start with visible text "${visibleText}"`
    );
  }

  const gearSlots = buttons.filter((b) => hasClassToken(b.openTag, 'hq-gear-spotlight-slot'));
  assert.equal(gearSlots.length, 4, `expected 4 gear slots, got ${gearSlots.length}`);
  for (const slotBtn of gearSlots) {
    assert.equal(extractAttr(slotBtn.openTag, 'aria-label'), null, 'gear slot must not override native text with aria-label');
    const { visibleText, accessibleText, unhiddenMaterialIcons } = inspectButtonFragment(slotBtn.innerHtml);
    assert.equal(unhiddenMaterialIcons.length, 0);
    assert.ok(normalizeLabel(accessibleText).startsWith(normalizeLabel(visibleText)));
  }

  // Also render and audit the All Trophies Showcase modal (default and slot-targeting states)
  const host = document.createElement('div');
  host.setMockHtml(
    '<div class="hero-hq-container"><button id="hq-view-all-trophies-btn"></button><button data-pin-slot="0"></button><button id="hq-close-all-trophies-btn"></button></div>'
  );
  try {
    attachHeroHQListeners();
    const openBtn = document.getElementById('hq-view-all-trophies-btn');
    assert.ok(openBtn, 'missing mock #hq-view-all-trophies-btn');
    openBtn.click();
    const modalHtml = renderHeroHQView();
    assert.ok(
      modalHtml.includes('hq-showcase-weapon-pedestal-slot'),
      'expected HeroHQView showcase modal to render after clicking #hq-view-all-trophies-btn'
    );
    auditButtonsLabelInName(modalHtml, 'HeroHQView (Showcase Modal)');

    // Trigger slot-targeting mode for Spotlight #1 and verify .hq-showcase-direct-pin-btn
    const pinSlotBtn = document.querySelector('[data-pin-slot="0"]');
    assert.ok(pinSlotBtn, 'missing mock [data-pin-slot="0"]');
    pinSlotBtn.click();
    const targetedModalHtml = renderHeroHQView();
    const targetedButtons = auditButtonsLabelInName(
      targetedModalHtml,
      'HeroHQView (Slot-Targeting Showcase Modal)'
    );
    const directPinBtns = targetedButtons.filter((b) =>
      hasClassToken(b.openTag, 'hq-showcase-direct-pin-btn')
    );
    assert.ok(
      directPinBtns.length > 0,
      'expected at least one .hq-showcase-direct-pin-btn when targeting a spotlight slot'
    );
    for (const pinBtn of directPinBtns) {
      const pinAria = extractAttr(pinBtn.openTag, 'aria-label');
      const { visibleText } = inspectButtonFragment(pinBtn.innerHtml);
      assert.equal(visibleText, 'Pin to #1');
      assert.ok(
        pinAria && normalizeLabel(pinAria).startsWith('pin to #1'),
        `.hq-showcase-direct-pin-btn aria-label "${pinAria}" must start with "Pin to #1"`
      );
      assert.ok(
        pinAria.includes('in Spotlight'),
        `.hq-showcase-direct-pin-btn aria-label "${pinAria}" should include trailing Spotlight context`
      );
    }
  } finally {
    const closeBtn = document.getElementById('hq-close-all-trophies-btn');
    if (closeBtn && typeof closeBtn.click === 'function') closeBtn.click();
    host.setMockHtml('');
  }
});

check('DancePartyView: #arcade-pet-actor starts aria-label with "Tap to Warm Up!" and passes button audit', () => {
  setArcadeSegment('move');
  try {
    const html = renderDancePartyView();
    const buttons = auditButtonsLabelInName(html, 'DancePartyView', { checkUnhiddenMaterialIcons: false });
    const petActor = buttons.find((b) => extractAttr(b.openTag, 'id') === 'arcade-pet-actor');
    assert.ok(petActor, 'missing #arcade-pet-actor');
    const ariaLabel = extractAttr(petActor.openTag, 'aria-label');
    const { visibleText } = inspectButtonFragment(petActor.innerHtml);
    assert.equal(visibleText, 'Tap to Warm Up!');
    assert.ok(
      ariaLabel && normalizeLabel(ariaLabel).startsWith(normalizeLabel(visibleText)),
      `#arcade-pet-actor aria-label "${ariaLabel}" must start with "${visibleText}"`
    );
  } finally {
    setArcadeSegment('games');
  }
});

check('GiftCrateModal: floating banner and unopened crate button start aria-label with exact visible text', () => {
  const prevCrates = store.state.pendingGiftCrates;
  const prevActiveId = store.state.activeUnboxingCrateId;
  const prevView = store.state.activeView;
  try {
    const heroId = store.state.selectedHero?.id || 'hero_1';
    store.state.activeView = 'dashboard';
    store.state.pendingGiftCrates = [
      {
        id: 'crate_label_test',
        targetChildProfile: heroId,
        openedBy: [],
        item: { name: 'Star Cape', category: 'gear', desc: 'Shiny cape' }
      }
    ];
    store.state.activeUnboxingCrateId = 'crate_label_test';

    const bannerHtml = renderGiftCrateWidget();
    const bannerButtons = auditButtonsLabelInName(bannerHtml, 'GiftCrateModal (Banner)');
    const bannerBtn = bannerButtons.find((b) => extractAttr(b.openTag, 'id') === 'floating-gift-crate-banner');
    assert.ok(bannerBtn, 'missing #floating-gift-crate-banner');
    const bannerVisible = inspectButtonFragment(bannerBtn.innerHtml).visibleText;
    const bannerAria = extractAttr(bannerBtn.openTag, 'aria-label');
    assert.equal(bannerVisible, 'Surprise Gift! Star Cape');
    assert.ok(
      normalizeLabel(bannerAria).startsWith(normalizeLabel(bannerVisible)),
      `banner aria-label "${bannerAria}" must start with "${bannerVisible}"`
    );

    const modalHtml = renderGiftCrateModal();
    const modalButtons = auditButtonsLabelInName(modalHtml, 'GiftCrateModal (Unopened)');
    const tapMeBtn = modalButtons.find((b) => inspectButtonFragment(b.innerHtml).visibleText === 'TAP ME!');
    assert.ok(tapMeBtn, 'missing unopened TAP ME! crate button');
    const tapMeAria = extractAttr(tapMeBtn.openTag, 'aria-label');
    assert.ok(
      tapMeAria && normalizeLabel(tapMeAria).startsWith('tap me!'),
      `unopened crate aria-label "${tapMeAria}" must start with "TAP ME!"`
    );
  } finally {
    store.state.pendingGiftCrates = prevCrates;
    store.state.activeUnboxingCrateId = prevActiveId;
    store.state.activeView = prevView;
  }
});

check('LetterSoundsView: all 26 alphabet buttons start accessible name with visible label (unpracticed and practiced)', () => {
  const hero = store.state.selectedHero;
  const prevPracticed = Array.isArray(hero?.practicedLetters) ? [...hero.practicedLetters] : [];
  try {
    if (hero) hero.practicedLetters = ['A'];
    const html = renderLetterSoundsView();
    const allButtons = auditButtonsLabelInName(html, 'LetterSoundsView', { checkUnhiddenMaterialIcons: false });
    const buttons = allButtons.filter((b) => extractAttr(b.openTag, 'data-letter') !== null);

    assert.equal(buttons.length, 26, `expected 26 alphabet buttons, got ${buttons.length}`);

    for (const { openTag, innerHtml } of buttons) {
      const letter = extractAttr(openTag, 'data-letter');
      const card = LETTER_SOUNDS.find((c) => c.letter === letter);
      assert.ok(card, `unknown letter card ${letter}`);

      assert.equal(
        extractAttr(openTag, 'aria-label'),
        null,
        `button[data-letter="${letter}"] must not override visible text with aria-label`
      );

      assert.ok(
        innerHtml.includes('aria-hidden="true"') && innerHtml.includes(card.emoji),
        `button[data-letter="${letter}"] emoji span must have aria-hidden="true"`
      );

      const isPracticed = letter === 'A';
      const { visibleText, accessibleText } = inspectButtonFragment(innerHtml);
      const expectedVisible = `${card.letter}${card.letter.toLowerCase()} ${card.word}`;
      const expectedAccessible = isPracticed ? `${expectedVisible}, practiced` : expectedVisible;

      assert.equal(visibleText, expectedVisible, `visible text for ${letter}`);
      assert.equal(accessibleText, expectedAccessible, `accessible name for ${letter}`);
      assert.ok(
        normalizeLabel(accessibleText).startsWith(normalizeLabel(visibleText)),
        `accessible name "${accessibleText}" must start with visible label "${visibleText}"`
      );
    }
  } finally {
    if (hero) hero.practicedLetters = prevPracticed;
  }
});

check('PetSanctuaryView: all 6 pet care toolbar buttons and unhatched #magic-egg-pedestal pass SC 2.5.3', () => {
  const html = renderPetSanctuaryView();
  const buttons = auditButtonsLabelInName(html, 'PetSanctuaryView', { checkUnhiddenMaterialIcons: false });
  const expected = [
    { id: 'action-feed-btn', visible: 'FEED', ariaLabel: 'Feed, pet treats' },
    { id: 'action-bath-btn', visible: 'BATH', ariaLabel: 'Bath, scrub in bubble lagoon' },
    { id: 'action-wardrobe-btn', visible: 'GEAR', ariaLabel: 'Gear, snap-on 3D forged gear' },
    { id: 'action-roster-dock-btn', visible: 'ROSTER', ariaLabel: 'Roster, 24 pet companions' },
    { id: 'action-expedition-btn', visible: 'EXPLORE', ariaLabel: 'Explore, send on adventure' },
    { id: 'action-workout-btn', visible: 'WORKOUT', ariaLabel: 'Workout, companion workout' }
  ];

  for (const spec of expected) {
    const btn = buttons.find((b) => extractAttr(b.openTag, 'id') === spec.id);
    assert.ok(btn, `missing button #${spec.id}`);

    const ariaLabel = extractAttr(btn.openTag, 'aria-label');
    assert.equal(ariaLabel, spec.ariaLabel, `#${spec.id} aria-label`);
    assert.ok(btn.innerHtml.includes('aria-hidden="true"'), `#${spec.id} decorative emoji span must have aria-hidden="true"`);

    const { visibleText } = inspectButtonFragment(btn.innerHtml);
    assert.equal(visibleText, spec.visible, `#${spec.id} visible text`);
    assert.ok(
      normalizeLabel(ariaLabel).startsWith(normalizeLabel(visibleText)),
      `#${spec.id} aria-label "${ariaLabel}" must start with visible text "${visibleText}"`
    );
  }

  // Unhatched-egg state: verify #magic-egg-pedestal hides decorative emojis and matches visible text
  const sanctuaryState = store.getPetSanctuaryState();
  const prevEggs = Array.isArray(sanctuaryState.unhatchedEggs) ? [...sanctuaryState.unhatchedEggs] : [];
  try {
    sanctuaryState.unhatchedEggs = [
      { id: 'egg_label_in_name_test', targetChildProfile: 'all', petId: '2' }
    ];
    const eggHtml = renderPetSanctuaryView();
    const eggButtons = auditButtonsLabelInName(eggHtml, 'PetSanctuaryView (Unhatched Egg)', {
      checkUnhiddenMaterialIcons: false
    });
    const eggBtn = eggButtons.find((b) => extractAttr(b.openTag, 'id') === 'magic-egg-pedestal');
    assert.ok(eggBtn, 'missing #magic-egg-pedestal in unhatched-egg state');
    assert.ok(
      eggBtn.innerHtml.includes('aria-hidden="true"'),
      '#magic-egg-pedestal decorative egg/spark container must have aria-hidden="true"'
    );
    const { visibleText } = inspectButtonFragment(eggBtn.innerHtml);
    const ariaLabel = extractAttr(eggBtn.openTag, 'aria-label');
    assert.equal(visibleText, 'Mysterious Magic Egg! Tap to crack & hatch (3 taps left)');
    assert.ok(
      ariaLabel && normalizeLabel(ariaLabel).startsWith(normalizeLabel(visibleText)),
      `#magic-egg-pedestal aria-label "${ariaLabel}" must start with "${visibleText}"`
    );
  } finally {
    sanctuaryState.unhatchedEggs = prevEggs;
  }
});

check('BattleView: ready and active shield states keep deflect, blast, and live shield countdown labels in name', () => {
  const readyHtml = renderBattleView();
  const readyButtons = auditButtonsLabelInName(readyHtml, 'BattleView (Ready)');

  const deflectBtn = readyButtons.find((b) => extractAttr(b.openTag, 'id') === 'battle-deflect-sweep-btn');
  assert.ok(deflectBtn, 'missing #battle-deflect-sweep-btn');
  const deflectVisible = inspectButtonFragment(deflectBtn.innerHtml).visibleText;
  const deflectAria = extractAttr(deflectBtn.openTag, 'aria-label');
  assert.equal(deflectVisible, 'DEFLECT & SWEEP');
  assert.ok(
    deflectAria && normalizeLabel(deflectAria).startsWith(normalizeLabel(deflectVisible)),
    `#battle-deflect-sweep-btn aria-label "${deflectAria}" must start with "${deflectVisible}"`
  );

  const blastBtn = readyButtons.find((b) => extractAttr(b.openTag, 'id') === 'supernova-blast-btn');
  assert.ok(blastBtn, 'missing #supernova-blast-btn');
  const blastVisible = inspectButtonFragment(blastBtn.innerHtml).visibleText;
  const blastAria = extractAttr(blastBtn.openTag, 'aria-label');
  assert.equal(blastVisible, 'BLAST!');
  assert.ok(
    blastAria && normalizeLabel(blastAria).startsWith(normalizeLabel(blastVisible)),
    `#supernova-blast-btn aria-label "${blastAria}" must start with "${blastVisible}"`
  );

  const readyShieldBtn = readyButtons.find((b) => extractAttr(b.openTag, 'id') === 'minty-shield-btn');
  assert.ok(readyShieldBtn, 'missing #minty-shield-btn in ready state');
  assert.equal(extractAttr(readyShieldBtn.openTag, 'aria-live'), null, '#minty-shield-btn must not set aria-live');
  assert.ok(
    readyShieldBtn.innerHtml.includes('aria-hidden="true"') && readyShieldBtn.innerHtml.includes('❄️'),
    '#minty-shield-btn decorative snowflake must be aria-hidden="true"'
  );
  const readyShieldVisible = inspectButtonFragment(readyShieldBtn.innerHtml).visibleText;
  const readyShieldAria = extractAttr(readyShieldBtn.openTag, 'aria-label');
  assert.equal(readyShieldVisible, 'SHIELD');
  assert.ok(
    readyShieldAria && normalizeLabel(readyShieldAria).startsWith('shield'),
    `#minty-shield-btn ready aria-label "${readyShieldAria}" must start with "SHIELD"`
  );

  // Active shield state + live DOM sync via activateMintyShield -> syncCockpitHUD -> syncLabelInName
  const prevShieldState = hanaBattle3DService.mintyShieldState;
  const host = document.createElement('div');
  host.setMockHtml(
    '<div><button id="minty-shield-btn" aria-label="SHIELD, Minty Shield"><span id="minty-shield-label">SHIELD</span></button><div id="minty-shield-charge-bar"></div></div>'
  );
  try {
    startBattle({ manualMode: true, simulate: true });
    hanaBattle3DService.mintyShieldState = { active: true, remainingSec: 4, integrity: 3 };
    const activated = activateMintyShield('button');
    assert.equal(activated, true, 'expected activateMintyShield to activate in brush phase');

    const liveShieldBtn = document.getElementById('minty-shield-btn');
    const liveShieldLabel = document.getElementById('minty-shield-label');
    assert.ok(liveShieldBtn && liveShieldLabel, 'missing live #minty-shield-btn or #minty-shield-label');
    const liveText = liveShieldLabel.textContent;
    const liveAria = liveShieldBtn.getAttribute('aria-label');
    assert.match(liveText, /^\d+s$/, `expected countdown text like "5s", got "${liveText}"`);
    assert.ok(
      liveAria && normalizeLabel(liveAria).startsWith(normalizeLabel(liveText)),
      `live #minty-shield-btn aria-label "${liveAria}" must start with "${liveText}"`
    );
    assert.equal(liveShieldBtn.getAttribute('aria-live'), null, 'live #minty-shield-btn must not set aria-live');

    const activeHtml = renderBattleView();
    const activeButtons = auditButtonsLabelInName(activeHtml, 'BattleView (Active Shield)');
    const activeShieldBtn = activeButtons.find((b) => extractAttr(b.openTag, 'id') === 'minty-shield-btn');
    assert.ok(activeShieldBtn, 'missing #minty-shield-btn in active state');
    assert.equal(extractAttr(activeShieldBtn.openTag, 'aria-live'), null, 'active #minty-shield-btn must not set aria-live');
    const activeVisible = inspectButtonFragment(activeShieldBtn.innerHtml).visibleText;
    const activeAria = extractAttr(activeShieldBtn.openTag, 'aria-label');
    assert.match(activeVisible, /^\d+s$/, `expected active visible countdown text, got "${activeVisible}"`);
    assert.ok(
      activeAria && normalizeLabel(activeAria).startsWith(normalizeLabel(activeVisible)),
      `active #minty-shield-btn aria-label "${activeAria}" must start with "${activeVisible}"`
    );
  } finally {
    abandonBattleIfRunning();
    hanaBattle3DService.mintyShieldState = prevShieldState;
    host.setMockHtml('');
  }
});

check('MysterySurpriseModal: egg and chest states start #mystery-tap-target aria-label with "TAP RAPIDLY!"', () => {
  const prevSurprise = store.state.mysterySurprise;
  try {
    for (const variant of [
      { type: 'egg', expectedContext: 'mystery companion egg' },
      { type: 'chest', expectedContext: 'mystery treasure chest' }
    ]) {
      store.state.mysterySurprise = {
        isOpen: true,
        type: variant.type,
        title: variant.type === 'egg' ? 'Sparkle Pup' : 'Star Shield',
        category: variant.type === 'egg' ? 'Companion' : 'Gear',
        desc: 'Unlocked reward'
      };
      const html = renderMysterySurpriseModal();
      const buttons = auditButtonsLabelInName(html, `MysterySurpriseModal (${variant.type})`);
      const tapBtn = buttons.find((b) => extractAttr(b.openTag, 'id') === 'mystery-tap-target');
      assert.ok(tapBtn, `missing #mystery-tap-target in ${variant.type} state`);
      assert.ok(
        tapBtn.innerHtml.includes('<span aria-hidden="true">👆</span>'),
        `#mystery-tap-target decorative pointer emoji must have aria-hidden="true" (${variant.type})`
      );
      const { visibleText } = inspectButtonFragment(tapBtn.innerHtml);
      const ariaLabel = extractAttr(tapBtn.openTag, 'aria-label');
      assert.equal(visibleText, 'TAP RAPIDLY!');
      assert.ok(
        ariaLabel && normalizeLabel(ariaLabel).startsWith('tap rapidly!'),
        `#mystery-tap-target aria-label "${ariaLabel}" must start with "TAP RAPIDLY!" (${variant.type})`
      );
      assert.ok(
        ariaLabel.toLowerCase().includes(variant.expectedContext),
        `#mystery-tap-target aria-label "${ariaLabel}" must include "${variant.expectedContext}"`
      );
    }
  } finally {
    store.state.mysterySurprise = prevSurprise;
  }
});

check('FridgeDisplayView: fridge mode exit button uses visible "Fridge mode off" directly without conflicting aria-label', () => {
  try {
    setFridgeMode(true);
    const htmlOn = renderFridgeDisplayView();
    const buttonsOn = auditButtonsLabelInName(htmlOn, 'FridgeDisplayView (On)', { checkUnhiddenMaterialIcons: false });
    const exitOn = buttonsOn.find((b) => b.openTag.includes('data-fridge-exit'));
    assert.ok(exitOn, 'missing data-fridge-exit button when fridge mode is on');

    assert.equal(
      extractAttr(exitOn.openTag, 'aria-label'),
      null,
      'button[data-fridge-exit] must not set a conflicting aria-label when fridge mode is active'
    );
    assert.equal(inspectButtonFragment(exitOn.innerHtml).accessibleText, 'Fridge mode off');

    setFridgeMode(false);
    const htmlOff = renderFridgeDisplayView();
    const buttonsOff = auditButtonsLabelInName(htmlOff, 'FridgeDisplayView (Off)', { checkUnhiddenMaterialIcons: false });
    const exitOff = buttonsOff.find((b) => b.openTag.includes('data-fridge-exit'));
    assert.ok(exitOff, 'missing data-fridge-exit button when fridge mode is off');

    assert.equal(extractAttr(exitOff.openTag, 'aria-label'), 'Leave fridge display');
    assert.ok(exitOff.innerHtml.includes('aria-hidden="true"'), 'close icon should remain aria-hidden="true"');
  } finally {
    setFridgeMode(false);
  }
});

check('StoryLibraryView: all buttons and .story-library-read-link anchors pass SC 2.5.3 Label in Name', () => {
  const hero = store.state.selectedHero;
  const prevLibrary = hero?.pictureBookLibrary ? structuredClone(hero.pictureBookLibrary) : undefined;
  try {
    if (hero) {
      hero.pictureBookLibrary = {
        preferredLevel: 'all',
        readAlongOnly: false,
        savedSlugs: [],
        recentlyOpened: []
      };
    }
    __resetStoryLibraryStateForTests();
    const html = renderStoryLibraryView();
    const { links } = auditInteractiveLabelInName(html, 'StoryLibraryView');

    const readLinksWithVisibleText = links.filter((link) => {
      if (!hasClassToken(link.openTag, 'story-library-read-link')) return false;
      const { visibleText } = inspectButtonFragment(link.innerHtml);
      return /[a-z0-9]/i.test(visibleText);
    });

    assert.ok(
      readLinksWithVisibleText.length > 0,
      'expected at least one .story-library-read-link anchor with visible text'
    );

    for (const link of readLinksWithVisibleText) {
      const { visibleText, unhiddenMaterialIcons } = inspectButtonFragment(link.innerHtml);
      const ariaLabel = extractAttr(link.openTag, 'aria-label');
      assert.equal(visibleText, 'Read on StoryWeaver');
      assert.equal(unhiddenMaterialIcons.length, 0);
      assert.ok(
        ariaLabel && normalizeLabel(ariaLabel).startsWith('read on storyweaver'),
        `.story-library-read-link aria-label "${ariaLabel}" must start with "Read on StoryWeaver"`
      );
      assert.ok(
        ariaLabel.includes('(opens in a new tab)'),
        `.story-library-read-link aria-label "${ariaLabel}" must preserve new-tab notice`
      );
    }

    // Verify buildLabelInName edge cases for Story Library read links
    assert.equal(
      buildLabelInName('Read on StoryWeaver', 'Fish & "Chips" <1> (opens in a new tab)'),
      'Read on StoryWeaver, Fish & "Chips" <1> (opens in a new tab)'
    );
    assert.equal(
      buildLabelInName('Read on StoryWeaver', '(opens in a new tab)'),
      'Read on StoryWeaver, (opens in a new tab)'
    );
  } finally {
    if (hero) {
      if (prevLibrary === undefined) delete hero.pictureBookLibrary;
      else hero.pictureBookLibrary = prevLibrary;
    }
    __resetStoryLibraryStateForTests();
  }
});

if (failed) {
  console.error(`\n❌ ${failed} Label in Name check(s) failed`);
  process.exit(1);
}
console.log('\n✅ Label in Name checks passed');
process.exit(0);
