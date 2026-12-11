// WCAG 2.2 SC 2.5.3 (Label in Name) regression checks for LetterSoundsView,
// PetSanctuaryView, and FridgeDisplayView.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { LETTER_SOUNDS } from '../shared/phonics.js';
import { renderLetterSoundsView } from '../src/views/LetterSoundsView.js';
import { renderPetSanctuaryView } from '../src/views/PetSanctuaryView.js';
import { renderFridgeDisplayView } from '../src/views/FridgeDisplayView.js';
import { setFridgeMode } from '../src/services/fridgeModeService.js';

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

function stripTags(html) {
  let out = '';
  let inTag = false;
  for (let i = 0; i < html.length; i += 1) {
    const ch = html[i];
    if (ch === '<') {
      inTag = true;
    } else if (ch === '>') {
      inTag = false;
    } else if (!inTag) {
      out += ch;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

function removeAriaHiddenSpans(html) {
  return html.replace(/<span\b[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/gi, '');
}

function removeSrOnlySpans(html) {
  return html.replace(/<span\b[^>]*class="[^"]*\bsr-only\b[^"]*"[^>]*>[\s\S]*?<\/span>/gi, '');
}

function extractAttr(openTag, attr) {
  const m = openTag.match(new RegExp(`\\b${attr}="([^"]*)"`, 'i'));
  return m ? m[1] : null;
}

function normalizeLabel(str) {
  return str.replace(/\s+/g, ' ').trim().toLowerCase();
}

console.log('\n♿ WCAG 2.2 SC 2.5.3 Label in Name regression checks');

check('LetterSoundsView: all 26 alphabet buttons start accessible name with visible label (unpracticed and practiced)', () => {
  const hero = store.state.selectedHero;
  const prevPracticed = Array.isArray(hero?.practicedLetters) ? [...hero.practicedLetters] : [];
  try {
    if (hero) hero.practicedLetters = ['A'];
    const html = renderLetterSoundsView();
    const buttons = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)]
      .filter(([, attrs]) => /\bdata-letter="/.test(attrs));

    assert.equal(buttons.length, 26, `expected 26 alphabet buttons, got ${buttons.length}`);

    for (const [, attrs, inner] of buttons) {
      const letter = extractAttr(attrs, 'data-letter');
      const card = LETTER_SOUNDS.find((c) => c.letter === letter);
      assert.ok(card, `unknown letter card ${letter}`);

      assert.equal(
        extractAttr(attrs, 'aria-label'),
        null,
        `button[data-letter="${letter}"] must not override visible text with aria-label`
      );

      const emojiSpan = inner.match(/<span\b[^>]*>[^<]*<\/span>/gi)?.find((s) => s.includes(card.emoji));
      assert.ok(
        emojiSpan && /aria-hidden="true"/.test(emojiSpan),
        `button[data-letter="${letter}"] emoji span must have aria-hidden="true"`
      );

      const isPracticed = letter === 'A';
      const visibleText = stripTags(removeSrOnlySpans(removeAriaHiddenSpans(inner)));
      const accessibleName = stripTags(removeAriaHiddenSpans(inner));
      const expectedVisible = `${card.letter}${card.letter.toLowerCase()} ${card.word}`;
      const expectedAccessible = isPracticed ? `${expectedVisible}, practiced` : expectedVisible;

      assert.equal(visibleText, expectedVisible, `visible text for ${letter}`);
      assert.equal(accessibleName, expectedAccessible, `accessible name for ${letter}`);
      assert.ok(
        normalizeLabel(accessibleName).startsWith(normalizeLabel(visibleText)),
        `accessible name "${accessibleName}" must start with visible label "${visibleText}"`
      );
    }
  } finally {
    if (hero) hero.practicedLetters = prevPracticed;
  }
});

check('PetSanctuaryView: all 6 pet care toolbar buttons start aria-label with visible text and hide emojis', () => {
  const html = renderPetSanctuaryView();
  const expected = [
    { id: 'action-feed-btn', visible: 'FEED', ariaLabel: 'Feed, pet treats' },
    { id: 'action-bath-btn', visible: 'BATH', ariaLabel: 'Bath, scrub in bubble lagoon' },
    { id: 'action-wardrobe-btn', visible: 'GEAR', ariaLabel: 'Gear, snap-on 3D forged gear' },
    { id: 'action-roster-dock-btn', visible: 'ROSTER', ariaLabel: 'Roster, 24 pet companions' },
    { id: 'action-expedition-btn', visible: 'EXPLORE', ariaLabel: 'Explore, send on adventure' },
    { id: 'action-workout-btn', visible: 'WORKOUT', ariaLabel: 'Workout, companion workout' }
  ];

  for (const spec of expected) {
    const re = new RegExp(`<button\\b([^>]*\\bid="${spec.id}"[^>]*)>([\\s\\S]*?)<\\/button>`, 'i');
    const match = html.match(re);
    assert.ok(match, `missing button #${spec.id}`);

    const [, attrs, inner] = match;
    const ariaLabel = extractAttr(attrs, 'aria-label');
    assert.equal(ariaLabel, spec.ariaLabel, `#${spec.id} aria-label`);

    const spans = [...inner.matchAll(/<span\b([^>]*)>([\s\S]*?)<\/span>/gi)];
    assert.ok(spans.length >= 2, `#${spec.id} should contain emoji and label spans`);
    assert.match(spans[0][1], /\baria-hidden="true"/, `#${spec.id} decorative emoji span must have aria-hidden="true"`);

    const visibleText = stripTags(removeAriaHiddenSpans(inner));
    assert.equal(visibleText, spec.visible, `#${spec.id} visible text`);
    assert.ok(
      normalizeLabel(ariaLabel).startsWith(normalizeLabel(visibleText)),
      `#${spec.id} aria-label "${ariaLabel}" must start with visible text "${visibleText}"`
    );
  }
});

check('FridgeDisplayView: fridge mode exit button uses visible "Fridge mode off" directly without conflicting aria-label', () => {
  try {
    setFridgeMode(true);
    const htmlOn = renderFridgeDisplayView();
    const matchOn = htmlOn.match(/<button\b([^>]*\bdata-fridge-exit\b[^>]*)>([\s\S]*?)<\/button>/i);
    assert.ok(matchOn, 'missing data-fridge-exit button when fridge mode is on');

    const [, attrsOn, innerOn] = matchOn;
    assert.equal(
      extractAttr(attrsOn, 'aria-label'),
      null,
      'button[data-fridge-exit] must not set a conflicting aria-label when fridge mode is active'
    );
    const accessibleNameOn = stripTags(removeAriaHiddenSpans(innerOn));
    assert.equal(accessibleNameOn, 'Fridge mode off');

    setFridgeMode(false);
    const htmlOff = renderFridgeDisplayView();
    const matchOff = htmlOff.match(/<button\b([^>]*\bdata-fridge-exit\b[^>]*)>([\s\S]*?)<\/button>/i);
    assert.ok(matchOff, 'missing data-fridge-exit button when fridge mode is off');

    const [, attrsOff, innerOff] = matchOff;
    assert.equal(extractAttr(attrsOff, 'aria-label'), 'Leave fridge display');
    assert.match(innerOff, /aria-hidden="true"/, 'close icon should remain aria-hidden="true"');
  } finally {
    setFridgeMode(false);
  }
});

if (failed) {
  console.error(`\n❌ ${failed} Label in Name check(s) failed`);
  process.exit(1);
}
console.log('\n✅ Label in Name checks passed');
process.exit(0);
